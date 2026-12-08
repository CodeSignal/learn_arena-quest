PROFILE ?= game
# Which version of the game is served at /: blank, player, playable, or final.
GAME_VERSION ?= final
export GAME_VERSION
BASE_URL ?= http://localhost:3000
COMPOSE_FILE := infrastructure/compose/compose.yml
# The address people open the sandbox at. GrowthBook and Grafana need to know it.
PUBLIC_ORIGIN ?= http://localhost:3000
export PUBLIC_ORIGIN
# Whoever opens the sandbox is signed in to the admin tools. `false` makes
# every tool ask for the sign-in values in .secrets/sandbox.env.
AUTO_SIGN_IN ?= true
export AUTO_SIGN_IN
# `false` leaves the game out of the workspace page, so the admin tools have
# all of it. For work that is done in a tool alone.
SHOW_GAME ?= true
export SHOW_GAME
# Profiles with Prometheus and Loki. In these the services also write their
# logs to a shared folder, and Grafana gets the dashboards and alerts over them.
OBSERVABILITY := $(if $(filter operations full,$(PROFILE)),true,false)
export OBSERVABILITY
# TOPOLOGY=single-host puts every service on one host, each on its own port
# (see docs/single-host.md).
TOPOLOGY ?= compose
ifeq ($(TOPOLOGY),single-host)
SINGLE_HOST := 127.0.0.1
export SINGLE_HOST
TOPOLOGY_FILES := -f infrastructure/compose/single-host.yml
endif
# TOPOLOGY=workspace runs every program of ours in one plain Node workspace,
# from the release's workspace archive, with only the tools as containers
# beside it (see docs/single-host.md).
ifeq ($(TOPOLOGY),workspace)
SINGLE_HOST := 127.0.0.1
export SINGLE_HOST
COMPOSE_FILE := infrastructure/compose/workspace.yml
export PROFILE
endif
# What the images are called. With a registry of your own in IMAGE_PREFIX,
# `make up PULL=1` fetches them from it instead of building.
IMAGE_PREFIX ?= arena-quest/
IMAGE_TAG ?= dev
export IMAGE_PREFIX IMAGE_TAG
COMPOSE_ALL := docker compose --env-file .secrets/sandbox.env -f $(COMPOSE_FILE) $(TOPOLOGY_FILES)
COMPOSE := $(COMPOSE_ALL) --profile $(PROFILE)
# One-off commands build their image first, unless fetched ones are in use.
RUN_BUILD := $(if $(PULL),,--build)

# Settings for `make simulate`. The defaults are the baseline dataset.
PLAYERS ?= 1000
DAYS ?= 30
SEED ?= 42

.PHONY: up down health bootstrap verify-profile test-verify-profile simulate sql verify-dataset clock event fault page load reset state seed images

bootstrap:
	@./scripts/bootstrap.sh

# PULL=1 fetches the images (IMAGE_PREFIX, IMAGE_TAG) and builds nothing.
up: bootstrap
	$(COMPOSE) up -d $(if $(PULL),--no-build --pull always,--build)
	@$(MAKE) health
	@./scripts/wait-ready.sh $(PROFILE) $(BASE_URL)
	@echo $(BASE_URL)

# Stops everything, whichever profile started it, and removes its data. So
# switching profiles is `make down` and then `make up PROFILE=<the other>`.
down: bootstrap
	docker compose --env-file .secrets/sandbox.env -f $(COMPOSE_FILE) -f infrastructure/compose/single-host.yml --profile '*' down --remove-orphans --volumes

health:
	./scripts/health.sh $(BASE_URL)

verify-profile:
	./scripts/verify-profile.sh $(PROFILE)

test-verify-profile:
	./scripts/test-verify-profile.sh

# Replaces the simulated players with a newly generated set. Needs a profile
# with the event collector: analytics, experiments, or full.
#   make simulate PROFILE=analytics PLAYERS=200 DAYS=14 SEED=7
#   make simulate PROFILE=analytics PLAYERS=50 DAYS=7 COMBAT=1   (every kill, pickup, and hit)
simulate: bootstrap
	$(if $(filter workspace,$(TOPOLOGY)),$(SIMULATOR),$(COMPOSE) run $(RUN_BUILD) --rm dataset) simulate --players $(PLAYERS) --days $(DAYS) --seed $(SEED) $(if $(COMBAT),--combat-events)

# Runs a query on the analytics database as the role that may only read.
#   make sql PROFILE=analytics QUERY="SELECT count(*) FROM sessions"
#   make sql PROFILE=analytics FILE=query.sql
PSQL := PGPASSWORD="$$ANALYTICS_READER_PASSWORD" psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U "$$ANALYTICS_READER_USER" -d "$$ANALYTICS_DB"
sql: bootstrap
ifdef FILE
	@$(COMPOSE) exec -T postgres sh -c '$(PSQL)' < $(FILE)
else
	@$(COMPOSE) exec -T postgres sh -c '$(PSQL) -c "$$1"' sh "$(QUERY)"
endif

# Checks that queries on the loaded baseline give the numbers in its manifest.
verify-dataset:
	./scripts/verify-dataset.sh $(PROFILE)

# The sandbox's controls, run inside the workspace-api container, and the
# simulator, run as a container of its own. In a workspace both are programs.
LAB := $(COMPOSE) exec -T workspace-api node dist/cli.js
SIMULATOR := $(COMPOSE) run $(RUN_BUILD) --rm --no-deps dataset
FRONT_DOOR := http://$(if $(SINGLE_HOST),$(SINGLE_HOST),ingress):3000
ifeq ($(TOPOLOGY),workspace)
LAB := $(COMPOSE) exec -T -e SINGLE_HOST=127.0.0.1 workspace node workspace-api/cli.js
SIMULATOR := $(COMPOSE) exec -T workspace node simulator/cli.js
endif

# The game server's clock. Needs a profile with Nakama.
#   make clock PROFILE=backend              show it
#   make clock PROFILE=backend ADVANCE=1d   move it forward: 90s, 15m, 6h, 1d, 2w
#   make clock PROFILE=backend RESET=1      back to the real time
clock: bootstrap
	@$(LAB) clock $(if $(ADVANCE),advance $(ADVANCE),$(if $(RESET),reset,))

# A new live event, open from now for DURATION of the game server's clock.
#   make event PROFILE=backend ID=friday-cup DURATION=10m
#   make event PROFILE=backend ID=veterans DURATION=7d MIN_RUNS=3 NAME="Veterans week"
DURATION ?= 10m
MIN_RUNS ?= 0
event: bootstrap
	@$(LAB) event "$(ID)" "$(DURATION)" "$(MIN_RUNS)" $(NAME)

# Faults: make the game server or the event collector slow or failing on purpose.
#   make fault PROFILE=full                                    show them all
#   make fault PROFILE=full SET="game_rpc_delay_ms=800"
#   make fault PROFILE=full SET="collector_error_rate=0.5 game_reward_failure_rate=1"
#   make fault PROFILE=full CLEAR=1
fault: bootstrap
	@$(LAB) fault $(if $(CLEAR),clear,$(if $(SET),set $(SET),))

# The workspace page with or without the game. Without it the admin tool has
# the whole page. SHOW_GAME=false at `make up` starts a sandbox that way.
#   make page PROFILE=analytics GAME=off
#   make page PROFILE=analytics GAME=on
page: bootstrap
	@$(LAB) page $(if $(GAME),game $(GAME),)

# Live load: players playing right now, through the sandbox's front door. They
# send events to the collector and, where there is a game server, report runs.
#   make load PROFILE=operations                      10 players for 60 seconds
#   make load PROFILE=full LOAD_PLAYERS=40 LOAD_SECONDS=300
LOAD_PLAYERS ?= 10
LOAD_SECONDS ?= 60
load: bootstrap
	$(SIMULATOR) play --url $(FRONT_DOOR) --players $(LOAD_PLAYERS) --seconds $(LOAD_SECONDS) --seed $(SEED)

# Back to how a new sandbox starts, in about a second: no players, no runs, no
# coins, no played events, no faults, the clock at the real time. The
# simulated players and GrowthBook are left as they are.
reset: bootstrap
	@$(LAB) reset

# The game server's state as JSON: players by the id their game signed in
# with, the ledger by reason, and the events. No times and no random ids, so
# the same reset, seed, and actions print the same text on any sandbox.
state: bootstrap
	@$(LAB) state

# A fixed cast of players for the game server: each signs in, plays, and some
# claim the daily reward, join the weekly event, and buy something. The same
# SEED_PLAYERS and SEED after a reset always give the same state.
#   make reset PROFILE=backend && make seed PROFILE=backend && make state PROFILE=backend
SEED_PLAYERS ?= 20
seed: bootstrap
	$(SIMULATOR) seed --url $(FRONT_DOOR) --players $(SEED_PLAYERS) --seed $(SEED)

# Builds every image under the names given, and pushes nothing.
#   make images IMAGE_PREFIX=ghcr.io/owner/repository/ IMAGE_TAG=v1
images: bootstrap
	$(COMPOSE_ALL) --profile '*' build
