#include "launcher.h"
#include "autoloader.h"
#include "notification.h"

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <unistd.h>

/* Send timeout for every transfer to elfldr, in seconds. Without it, a
 * send() to a stalled elfldr blocks forever: elfldr reads exact lengths
 * derived from the ELF header (MSG_WAITALL), so a sender that stops
 * leaves both sides waiting. The timeout closes the socket, elfldr
 * discards the truncated delivery, and a retry starts from a fresh
 * connection. */
#define ELFLDR_SEND_TIMEOUT_SEC 30

/* Every payload delivery gets a few real attempts: a transient refusal or
 * a broken connection is followed by a fresh socket and, for files, a rewind
 * to byte zero. elfldr discards a short stream when its socket closes, so
 * retrying the whole payload is safe. */
#define LAUNCH_ATTEMPTS 3

static void sleep_ms(unsigned int ms) {
    if (ms > 0) usleep((useconds_t)ms * 1000u);
}

static unsigned int launch_retry_delay_ms(int failed_attempt) {
    return failed_attempt == 1 ? 400u : 900u;
}

/* -----------------------------------------------------------------------
 * Internal: open a TCP connection to 127.0.0.1:ELFLDR_PORT
 * Returns the connected socket fd on success, -1 on failure.
 * ----------------------------------------------------------------------- */
static int connect_to_elfldr(void) {
    int sock = socket(AF_INET, SOCK_STREAM, 0);
    if (sock < 0) {
        return -1;
    }

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port   = htons(ELFLDR_PORT);
    addr.sin_addr.s_addr = inet_addr("127.0.0.1");

    if (connect(sock, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        int saved_errno = errno;
        close(sock);
        errno = saved_errno;
        return -1;
    }

#ifdef SO_NOSIGPIPE
    {
        int one = 1;
        (void)setsockopt(sock, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one));
    }
#endif

    if (setsockopt(sock, SOL_SOCKET, SO_SNDTIMEO,
                   &(struct timeval){ .tv_sec = ELFLDR_SEND_TIMEOUT_SEC, .tv_usec = 0 },
                   sizeof(struct timeval)) != 0) {
        printf("[autoloader] launcher: could not set a send timeout: %s\n", strerror(errno));
        fflush(stdout);
    }

    return sock;
}

/* -----------------------------------------------------------------------
 * Internal: stream 'len' bytes from 'data' to 'sock'
 * Returns 0 on success, -1 on error.
 * ----------------------------------------------------------------------- */
static int stream_bytes(int sock, const uint8_t *data, size_t len) {
    size_t offset = 0;
    while (offset < len) {
        ssize_t sent = send(sock, data + offset, len - offset, 0);
        if (sent < 0 && errno == EINTR)
            continue;
        if (sent <= 0) {
            if (sent == 0) {
                printf("[autoloader] launcher: send() closed after %zu/%zu bytes\n",
                       offset, len);
            } else {
                printf("[autoloader] launcher: send() failed after %zu/%zu bytes: %s\n",
                       offset, len, strerror(errno));
            }
            fflush(stdout);
            return -1;
        }
        offset += (size_t)sent;
    }
    return 0;
}

/* -----------------------------------------------------------------------
 * wait_for_elfldr_timeout
 *
 * Poll port 9021 with exponential backoff, starting at
 * ELFLDR_WAIT_INITIAL_MS and capping each sleep at ELFLDR_WAIT_MAX_MS until
 * timeout_ms has elapsed or a connection succeeds.
 * ----------------------------------------------------------------------- */
int wait_for_elfldr_timeout(unsigned int timeout_ms) {
    printf("[autoloader] Waiting up to %u ms for elfldr on port %d...\n",
           timeout_ms, ELFLDR_PORT);
    fflush(stdout);

    unsigned int waited = 0;
    unsigned int delay = ELFLDR_WAIT_INITIAL_MS;
    int attempt = 0;

    for (;;) {
        attempt++;
        int sock = connect_to_elfldr();
        if (sock >= 0) {
            close(sock);
            printf("[autoloader] elfldr ready (attempt %d, waited %u ms)\n",
                   attempt, waited);
            fflush(stdout);
            return 0;
        }

        if (waited >= timeout_ms)
            break;

        unsigned int remaining = timeout_ms - waited;
        unsigned int nap = delay < remaining ? delay : remaining;
        sleep_ms(nap);
        waited += nap;

        if (delay < ELFLDR_WAIT_MAX_MS) {
            unsigned int next = delay + delay / 2;
            if (next > ELFLDR_WAIT_MAX_MS)
                next = ELFLDR_WAIT_MAX_MS;
            delay = next;
        }
    }

    printf("[autoloader] elfldr did not become ready after %u ms (%d attempts)\n",
           waited, attempt);
    fflush(stdout);
    return -1;
}

/* -----------------------------------------------------------------------
 * wait_for_elfldr
 * ----------------------------------------------------------------------- */
int wait_for_elfldr(void) {
    return wait_for_elfldr_timeout(ELFLDR_WAIT_TIMEOUT_MS);
}

/* -----------------------------------------------------------------------
 * launch_elf_from_file
 * ----------------------------------------------------------------------- */
int launch_elf_from_file(const char *path) {
    printf("[autoloader] Launching ELF from file: %s\n", path);
    fflush(stdout);

    int fd = open(path, O_RDONLY);
    if (fd < 0) {
        printf("[autoloader] launch_file: open() failed for %s: %s\n",
               path, strerror(errno));
        fflush(stdout);
        return -1;
    }

    struct stat st;
    if (fstat(fd, &st) < 0) {
        printf("[autoloader] launch_file: fstat() failed: %s\n", strerror(errno));
        fflush(stdout);
        close(fd);
        return -1;
    }

    uint8_t buf[8192];
    for (int attempt = 1; attempt <= LAUNCH_ATTEMPTS; attempt++) {
        if (lseek(fd, 0, SEEK_SET) < 0) {
            printf("[autoloader] launch_file: lseek() failed: %s\n", strerror(errno));
            fflush(stdout);
            close(fd);
            return -1;
        }

        int sock = connect_to_elfldr();
        if (sock < 0) {
            int saved_errno = errno;
            printf("[autoloader] launch_file: connect attempt %d/%d failed: %s\n",
                   attempt, LAUNCH_ATTEMPTS, strerror(saved_errno));
            fflush(stdout);
        } else {
            ssize_t n = 0;
            size_t total = 0;
            int error = 0;

            while ((n = read(fd, buf, sizeof(buf))) > 0) {
                if (stream_bytes(sock, buf, (size_t)n) != 0) {
                    error = 1;
                    break;
                }
                total += (size_t)n;
            }

            if (n < 0) {
                printf("[autoloader] launch_file: read() error: %s\n", strerror(errno));
                fflush(stdout);
                error = 1;
            }

            close(sock);

            if (!error) {
                printf("[autoloader] launch_file: sent %zu bytes OK (attempt %d/%d)\n",
                       total, attempt, LAUNCH_ATTEMPTS);
                fflush(stdout);
                close(fd);
                return 0;
            }

            printf("[autoloader] launch_file: delivery attempt %d/%d failed after %zu bytes\n",
                   attempt, LAUNCH_ATTEMPTS, total);
            fflush(stdout);
        }

        if (attempt < LAUNCH_ATTEMPTS) {
            unsigned int delay = launch_retry_delay_ms(attempt);
            printf("[autoloader] launch_file: retrying in %u ms\n", delay);
            fflush(stdout);
            sleep_ms(delay);
        }
    }

    printf("[autoloader] launch_file: giving up on %s after %d attempts\n",
           path, LAUNCH_ATTEMPTS);
    fflush(stdout);
    close(fd);
    return -1;
}

/* -----------------------------------------------------------------------
 * launch_elf_from_memory
 * ----------------------------------------------------------------------- */
int launch_elf_from_memory(const uint8_t *data, size_t len) {
    printf("[autoloader] Launching ELF from memory (%zu bytes)\n", len);
    fflush(stdout);

    for (int attempt = 1; attempt <= LAUNCH_ATTEMPTS; attempt++) {
        int sock = connect_to_elfldr();
        if (sock < 0) {
            int saved_errno = errno;
            printf("[autoloader] launch_mem: connect attempt %d/%d failed: %s\n",
                   attempt, LAUNCH_ATTEMPTS, strerror(saved_errno));
            fflush(stdout);
        } else {
            int ret = stream_bytes(sock, data, len);
            close(sock);

            if (ret == 0) {
                printf("[autoloader] launch_mem: sent %zu bytes OK (attempt %d/%d)\n",
                       len, attempt, LAUNCH_ATTEMPTS);
                fflush(stdout);
                return 0;
            }

            printf("[autoloader] launch_mem: delivery attempt %d/%d failed\n",
                   attempt, LAUNCH_ATTEMPTS);
            fflush(stdout);
        }

        if (attempt < LAUNCH_ATTEMPTS) {
            unsigned int delay = launch_retry_delay_ms(attempt);
            printf("[autoloader] launch_mem: retrying in %u ms\n", delay);
            fflush(stdout);
            sleep_ms(delay);
        }
    }

    printf("[autoloader] launch_mem: giving up after %d attempts\n", LAUNCH_ATTEMPTS);
    fflush(stdout);
    return -1;
}
