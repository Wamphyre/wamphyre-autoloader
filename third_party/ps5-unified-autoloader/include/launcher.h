#pragma once

#include <stddef.h>
#include <stdint.h>

/**
 * Send an ELF file from the filesystem to the local elfldr socket (port 9021).
 * @param path  Full path to the .elf or .bin file.
 * @return 0 on success, -1 on failure.
 */
int launch_elf_from_file(const char *path);

/**
 * Send an in-memory ELF buffer to the local elfldr socket (port 9021).
 * Used for the embedded pldmgr.elf fallback.
 * @param data  Pointer to the ELF bytes.
 * @param len   Length of the buffer in bytes.
 * @return 0 on success, -1 on failure.
 */
int launch_elf_from_memory(const uint8_t *data, size_t len);

/**
 * Poll port 9021 until elfldr is ready to accept connections, or timeout_ms
 * elapses. Polling backs off from ELFLDR_WAIT_INITIAL_MS to
 * ELFLDR_WAIT_MAX_MS.
 * @return 0 if elfldr is ready, -1 if timed out.
 */
int wait_for_elfldr_timeout(unsigned int timeout_ms);

/**
 * Poll port 9021 until elfldr is ready, up to ELFLDR_WAIT_TIMEOUT_MS.
 * @return 0 if elfldr is ready, -1 if timed out.
 */
int wait_for_elfldr(void);
