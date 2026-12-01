# Source inside WSL after wsl-env.sh. Mirrors the repo to a native WSL folder (fast builds) and cds there.
# target/ stays in the mirror, so the program keypair (target/deploy/*-keypair.json) persists there.
SRC=/mnt/c/Users/tumom/Hackathons/nearcast/
export NEARCAST_BUILD="$REAL_HOME/nearcast-build"
mkdir -p "$NEARCAST_BUILD"
rsync -a --delete --exclude target --exclude node_modules --exclude .git --exclude app --exclude spikes \
  --exclude .anchor --exclude .surfpool --exclude test-ledger --exclude .worktrees --exclude .claude "$SRC" "$NEARCAST_BUILD/"
cd "$NEARCAST_BUILD"
