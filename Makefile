# Native installer plus a standalone PC setup host.
PYTHON := python3
LOADER := third_party/ps5-webkit-remote-loader
INSTALLER_COMMON := $(LOADER)/installer/common
include $(INSTALLER_COMMON)/common.mk
SDK ?= /opt/ps5-payload-sdk
CC := $(SDK)/bin/prospero-clang
STRIP := $(SDK)/bin/prospero-strip
TARGET := $(SDK)/target
CFLAGS := -Os -Wall -ffunction-sections -fdata-sections -Iinclude -I$(INSTALLER_COMMON) -I$(TARGET)/include
LDFLAGS := -Wl,--gc-sections
LIBS := $(TARGET)/lib/libmicrohttpd.a -L$(TARGET)/lib -lpthread \
        -lSceNetCtl -lSceUserService -lSceSystemService -lSceAppInstUtil
SRCS := src/main.c src/http_server.c $(INSTALLER_COMMON_SRCS)
ELF := installer.elf

# One version per make invocation, including dirty-tree builds.
ifndef BUILD_VERSION
BUILD_VERSION := $(shell $(PYTHON) tools/gen_version.py --print)
endif
export BUILD_VERSION

ifndef BUILD_TITLE
BUILD_TITLE := $(shell $(PYTHON) tools/gen_version.py --title)
endif

BUILDER := $(PYTHON) $(LOADER)/tools/build_standalone.py
CHAINS := poops relapse
# One standalone page per chain, carrying elfldr-check.js, the chain's exploit,
# then autoload.js. The chain sources are unmodified
# submodule payloads; each exploit prefetches elfldr/kexp itself.
# Autoloader appearance is embedded through the upstream builder's hooks.
# Each variable accepts a whitespace-separated list of file paths.
PAGE_CSS ?= frontend/autoloader/style.css
PAGE_JS ?= frontend/autoloader/app.js
PAGE_CONFIG := build/page-config.js
ELFLDR_TAG := v0.26-bb1e117
ELFLDR_VIRTUAL := shared/elfldr-ps5-$(ELFLDR_TAG).elf
PAGE_FLAGS := --elfldr $(ELFLDR_VIRTUAL)=build/deps/elfldr.elf \
              $(foreach file,$(PAGE_CSS),--css "$(file)") \
              --js "$(PAGE_CONFIG)" \
              $(foreach file,$(PAGE_JS),--js "$(file)")
APP_PAGE := build/autoloader/index.html
HOST_PAGE := build/host/index.html
STAGE := frontend/dist
REGISTRY := include/file_registry.h include/file_registry.c
ICONS := assets/icon0.png assets/icon.ico
INSTALLER_LOGO := frontend/installer-page/logo.svg
HOST_PAYLOAD ?= $(ELF)
# Vendored ps5-unified-autoloader sources; the ELF is built locally so the
# default chain (kstuff, ShadowMountPlus, etaHEN, Payload Manager) is embedded
# from the vendored kstuff/etaHEN and the freshly downloaded SMP/pldmgr.
UNIFIED := third_party/ps5-unified-autoloader
AUTOLOAD_ELF := build/deps/autoload.elf
AUTOLOAD_PAYLOAD_VIRTUAL ?= wamphyre-autoload.elf
HOST_PAYLOAD_VIRTUAL ?= $(if $(filter-out installer.elf,$(notdir $(HOST_PAYLOAD))),$(notdir $(HOST_PAYLOAD)),wamphyre-autoloader-installer_v$(BUILD_VERSION).elf)

# Optional cache-repair hardware test builds; use make clean all when changing.
SIMULATE ?= 0
ifneq ($(SIMULATE),0)
CFLAGS += -DINSTALLER_SIMULATE_CACHE_CORRUPTION=$(SIMULATE)
endif

all: $(ELF)

version:
	$(PYTHON) tools/gen_version.py

print-version:
	@echo $(BUILD_VERSION)

test:
	node tools/test_elfldr_check.js
	node tools/test_autoload_payload.js
	node tools/test_payload_queue.js
	node tools/test_retry_orchestrator.js
	# Backported ROP-worker park gates: ordering and refusal-to-arm checks.
	node $(LOADER)/tools/worker_park_test.mjs
	node tools/test_installer.js
	node tools/test_selection_flow.js

# Run on Linux or in the SDK container; PS5 services are stubbed.
test-native:
	$(PYTHON) $(LOADER)/tools/installer_common_test.py

icons: $(ICONS) $(INSTALLER_LOGO)
assets/icon0.png: assets/icon.svg tools/gen_icons.py
	$(PYTHON) tools/gen_icons.py
assets/icon.ico: assets/icon0.png
	@test -f $@ || $(PYTHON) tools/gen_icons.py

$(INSTALLER_LOGO): assets/icon.svg
	cp $< $@

payload-deps:
	./tools/download_deps.sh

# The unified autoloader ELF is built from the vendored sources against the
# local PS5 payload SDK. Its default chain embeds the payloads that
# payload-deps staged: the vendored kstuff-ng v1.04 and etaHEN
# with its config template, ShadowMountPlus (latest official release), and
# Payload Manager as the manager UI.
autoload-elf: payload-deps
	$(MAKE) -C $(UNIFIED) SDK="$(SDK)"
	cp $(UNIFIED)/autoloader.elf $(AUTOLOAD_ELF)

# One page per chain: ELF loader check first, then exploit and autoload. Both
# are cached, so the choice of chain never has to invalidate anything.
page: autoload-elf
	@mkdir -p build/autoloader
	$(PYTHON) tools/gen_version.py --page-config $(PAGE_CONFIG)
	@for chain in $(CHAINS); do \
	    echo "$(BUILDER) payloads/$$chain.js -> build/autoloader/$$chain.html"; \
	    $(BUILDER) $(CURDIR)/payloads/elfldr-check.js::$$chain payloads/$$chain.js $(CURDIR)/payloads/autoload.js::$(AUTOLOAD_PAYLOAD_VIRTUAL) \
	        --title "$(BUILD_TITLE)" $(PAGE_FLAGS) \
	        -o $(CURDIR)/build/autoloader/$$chain.html || exit 1; \
	done
# The autoload ELF ships as a cache sibling of the pages, not as base64 inside
# them: the page stays ~1.3 MB, the WebProcess holds bytes instead of text
# during the exploit, and one ELF serves both chains. The page prefetches it
# from its startup script before anything touches the kernel (see
# frontend/autoloader/app.js). This copy also keeps `make dev` working.
	cp build/deps/autoload.elf build/autoloader/$(AUTOLOAD_PAYLOAD_VIRTUAL)

registry: version page $(INSTALLER_LOGO)
	rm -rf $(STAGE)
	@mkdir -p $(STAGE)/app/$(BUILD_VERSION)
	cp frontend/installer-page/index.html $(INSTALLER_LOGO) $(STAGE)/
	cp frontend/pointer/index.html $(STAGE)/app/index.html
	@for chain in $(CHAINS); do \
	    cp build/autoloader/$$chain.html $(STAGE)/app/$(BUILD_VERSION)/$$chain.html || exit 1; \
	done
	cp build/deps/autoload.elf $(STAGE)/app/$(BUILD_VERSION)/$(AUTOLOAD_PAYLOAD_VIRTUAL)
	@echo "$(BUILD_VERSION)" > $(STAGE)/VERSION
	$(PYTHON) tools/gen_file_registry.py $(STAGE) $(word 1,$(REGISTRY)) $(word 2,$(REGISTRY))

$(ELF): registry icons $(SRCS) $(wildcard include/*.h) $(INSTALLER_COMMON_HEADERS)
	$(CC) $(CFLAGS) $(LDFLAGS) -o $@ $(SRCS) include/file_registry.c $(LIBS)
	$(STRIP) $@

# The setup host embeds the installer ELF. It packages both chains (Relapse as
# default index.html, Poops as poops.html) so firmwares where Relapse is
# unsupported (9.05, 11.40) are automatically routed to Poops.
HOST_RELAPSE := build/host/relapse.html
HOST_POOPS := build/host/poops.html

host: $(HOST_PAYLOAD) autoload-elf assets/icon.ico
	@mkdir -p build/host
	$(PYTHON) tools/gen_version.py --page-config $(PAGE_CONFIG)
	$(BUILDER) $(CURDIR)/payloads/elfldr-check.js::relapse payloads/relapse.js $(CURDIR)/payloads/autoload.js::$(HOST_PAYLOAD_VIRTUAL) \
	    --title "$(BUILD_TITLE)" $(PAGE_FLAGS) \
	    --embed $(HOST_PAYLOAD_VIRTUAL)=$(HOST_PAYLOAD) -o $(CURDIR)/$(HOST_RELAPSE)
	$(BUILDER) $(CURDIR)/payloads/elfldr-check.js::poops payloads/poops.js $(CURDIR)/payloads/autoload.js::$(HOST_PAYLOAD_VIRTUAL) \
	    --title "$(BUILD_TITLE)" $(PAGE_FLAGS) \
	    --embed $(HOST_PAYLOAD_VIRTUAL)=$(HOST_PAYLOAD) -o $(CURDIR)/$(HOST_POOPS)
	$(PYTHON) $(LOADER)/tools/build_host.py \
	    --page index.html=$(HOST_RELAPSE) \
	    --page poops.html=$(HOST_POOPS) \
	    --version $(BUILD_VERSION) --name "PS5 WAMPHYRE AUTOLOADER" --output wamphyre-autoloader-host.py

dev: page
	$(PYTHON) -m http.server 8123 --bind 127.0.0.1 --directory build/autoloader

clean:
	rm -rf $(STAGE) build/autoloader build/host
	rm -f $(ELF) $(REGISTRY) include/wampi_version.h wamphyre-autoloader-host.py
	rm -f $(PAGE_CONFIG)

.PHONY: all version print-version test test-native icons payload-deps page registry host dev clean
