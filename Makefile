# Uses .env.local when it exists (laptop), otherwise .env (Sprite). Override: make serve ENV_FILE=.env
ENV_FILE ?= $(if $(wildcard .env.local),.env.local,.env)
PORT     ?= 3000
VAULT    ?= ./vault
SERVICE  ?= chat
KE       := node --env-file=$(ENV_FILE) node_modules/knowledge-engine/dist

.DEFAULT_GOAL := help

.PHONY: help install check test test-unit test-integration e2e e2e-install format format-check env index query serve demo agent service-register service-status service-logs service-restart

help: ## List targets
	@grep -E '^[a-z0-9-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-18s %s\n", $$1, $$2}'
	@echo "  env file: $(ENV_FILE)"

install: ## Install dependencies from the lockfile
	npm ci

check: ## Syntax-check the server and check formatting
	node --check server.mjs
	npx prettier --check .

test: ## Unit + integration tests (offline: fake embedding and Claude services)
	npm test

test-unit: ## Unit tests only
	npm run test:unit

test-integration: ## Integration tests only: the real server on a temp vault and index
	npm run test:integration

e2e-install: ## Install the end-to-end test dependencies and Chromium
	cd e2e && npm ci && npx playwright install chromium

e2e: ## End-to-end browser tests (desktop, offline: the API is mocked in the browser)
	cd e2e && npx playwright test

format: ## Format all files with Prettier
	npx prettier --write .

format-check: ## Fail if any file isn't Prettier-formatted
	npx prettier --check .

env: ## Show which env file and variable names are in use (no values)
	@echo "$(ENV_FILE):" && sed -E 's/=.*//' $(ENV_FILE) | grep -v '^#' | grep .

index: ## Index the vault: make index VAULT=~/notes
	$(KE)/index-cli.js $(VAULT)

query: ## Search from the terminal: make query Q="eventual consistency"
	@test -n "$(Q)" || (echo 'Usage: make query Q="your question"' && exit 1)
	$(KE)/query-cli.js "$(Q)"

serve: ## Run the web chat on http://localhost:3000 (PORT=...)
	node --check server.mjs
	PORT=$(PORT) VAULT_PATH=$(VAULT) node --env-file=$(ENV_FILE) server.mjs

demo: ## Index demo-vault/ (12 linked sample notes) and serve the chat on it
	$(MAKE) index VAULT=./demo-vault
	$(MAKE) serve VAULT=./demo-vault

agent: ## Claude Code in the terminal with the search_vault tool (Sprite)
	set -a && . ./$(ENV_FILE) && set +a && claude

service-register: ## Sprite: run the web chat as a supervised service
	sprite-env service register $(SERVICE) --port $(PORT) --env PORT=$(PORT) --cwd "$(CURDIR)" --env VAULT_PATH=$(abspath $(VAULT)) -- npm start

service-status: ## Sprite: service status
	sprite-env service status $(SERVICE)

service-logs: ## Sprite: service logs
	sprite-env service logs $(SERVICE)

service-restart: ## Sprite: restart after pulling new code
	sprite-env service restart $(SERVICE)
