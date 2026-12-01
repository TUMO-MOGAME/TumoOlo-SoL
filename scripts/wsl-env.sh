# Source inside WSL: `source scripts/wsl-env.sh`
# Isolates the Solana CLI in a throwaway HOME so Tumo's real keypair is never used.
export REAL_HOME="${REAL_HOME:-$HOME}"
export CARGO_HOME="$REAL_HOME/.cargo"
export RUSTUP_HOME="$REAL_HOME/.rustup"
export PATH="$REAL_HOME/.local/bin:$REAL_HOME/.local/share/solana/install/active_release/bin:$REAL_HOME/.avm/bin:$CARGO_HOME/bin:$PATH"
export AVM_HOME="$REAL_HOME/.avm"
export HOME="$REAL_HOME/nearcast-home"
mkdir -p "$HOME/.config/solana"
if [ ! -f "$HOME/.config/solana/id.json" ]; then
  solana-keygen new --no-bip39-passphrase --silent -o "$HOME/.config/solana/id.json" >/dev/null
fi
solana config set --url https://api.devnet.solana.com --keypair "$HOME/.config/solana/id.json" >/dev/null
# Private RPC (OrbitFlare devnet). Lives outside the repo; never commit or print it.
[ -f "$HOME/.rpc" ] && source "$HOME/.rpc"
export RPC_URL="${RPC_URL:-https://api.devnet.solana.com}"
