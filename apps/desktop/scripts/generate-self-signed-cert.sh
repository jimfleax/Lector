#!/usr/bin/env bash
set -euo pipefail

# Generate a self-signed code-signing certificate and PKCS#12 (.p12) bundle
# for signing Lector desktop builds via electron-builder environment variables.
#
# SECURITY: Never store private keys, .p12/.pfx bundles, or passwords in git.
# Output defaults to ${XDG_CONFIG_HOME:-$HOME/.config}/lector-signing/.

usage() {
  cat <<'EOF'
Usage: generate-self-signed-cert.sh [OUTPUT_DIR]

Generates a self-signed code-signing key, X.509 certificate, and PKCS#12 (.p12)
bundle suitable for Windows/macOS electron-builder signing secrets.

Environment variables:
  CERT_PASSWORD   Password protecting the .p12 bundle (prompted if unset)
  CERT_CN         Certificate Common Name (default: "Lector Desktop")
  CERT_ORG        Certificate Organization (default: "Lector")
  CERT_DAYS       Validity period in days (default: 825)
  KEY_BITS        RSA key size in bits (default: 4096)
EOF
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi

if ! command -v openssl >/dev/null 2>&1; then
  echo "Error: openssl is required but not installed." >&2
  exit 1
fi

OUT_DIR="${1:-${XDG_CONFIG_HOME:-$HOME/.config}/lector-signing}"
CERT_CN="${CERT_CN:-Lector Desktop}"
CERT_ORG="${CERT_ORG:-Lector}"
CERT_DAYS="${CERT_DAYS:-825}"
KEY_BITS="${KEY_BITS:-4096}"

# Ensure output directory exists and resolve its canonical path.
mkdir -p "$OUT_DIR"
RESOLVED_OUT="$(cd "$OUT_DIR" && pwd -P)"

# Refuse to write certificates/keys inside a git repository.
if git -C "$RESOLVED_OUT" rev-parse --show-toplevel >/dev/null 2>&1; then
  REPO_ROOT="$(git -C "$RESOLVED_OUT" rev-parse --show-toplevel)"
  echo "Error: Refusing to write signing keys inside git repository: $REPO_ROOT" >&2
  echo "Choose an output directory outside the repository (default: \${XDG_CONFIG_HOME:-\$HOME/.config}/lector-signing)." >&2
  exit 1
fi

# Read certificate password securely without echoing or using a hardcoded default.
if [[ -z "${CERT_PASSWORD:-}" ]]; then
  if [[ ! -t 0 ]]; then
    echo "Error: CERT_PASSWORD must be set when running non-interactively." >&2
    exit 1
  fi
  read -rsp "Enter password for the PKCS#12 bundle: " CERT_PASSWORD
  echo
  read -rsp "Confirm password: " CERT_PASSWORD_CONFIRM
  echo
  if [[ "$CERT_PASSWORD" != "$CERT_PASSWORD_CONFIRM" ]]; then
    echo "Error: Passwords do not match." >&2
    exit 1
  fi
  unset CERT_PASSWORD_CONFIRM
fi

if [[ -z "$CERT_PASSWORD" ]]; then
  echo "Error: Password cannot be empty." >&2
  exit 1
fi

KEY_PATH="$RESOLVED_OUT/lector-code-signing.key"
CERT_PATH="$RESOLVED_OUT/lector-code-signing.crt"
P12_PATH="$RESOLVED_OUT/lector-code-signing.p12"
EXT_CFG="$(mktemp)"

cleanup() {
  rm -f "$EXT_CFG"
}
trap cleanup EXIT

umask 077

cat >"$EXT_CFG" <<EOF
[req]
distinguished_name = req_distinguished_name
x509_extensions = v3_codesign
prompt = no

[req_distinguished_name]
CN = ${CERT_CN}
O = ${CERT_ORG}

[v3_codesign]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
subjectKeyIdentifier = hash
EOF

openssl req -x509 \
  -newkey "rsa:${KEY_BITS}" \
  -sha256 \
  -days "$CERT_DAYS" \
  -nodes \
  -keyout "$KEY_PATH" \
  -out "$CERT_PATH" \
  -config "$EXT_CFG" \
  -extensions v3_codesign

export LECTOR_CERT_EXPORT_PASS="$CERT_PASSWORD"
openssl pkcs12 -export \
  -inkey "$KEY_PATH" \
  -in "$CERT_PATH" \
  -out "$P12_PATH" \
  -name "$CERT_CN" \
  -passout env:LECTOR_CERT_EXPORT_PASS
unset LECTOR_CERT_EXPORT_PASS

chmod 600 "$KEY_PATH" "$P12_PATH"
chmod 644 "$CERT_PATH"

cat <<EOF

Generated self-signed code-signing files (outside git):
  Private key : ${KEY_PATH} (mode 0600)
  Certificate : ${CERT_PATH} (mode 0644)
  PKCS#12     : ${P12_PATH} (mode 0600 — works for both Windows .pfx and macOS .p12)

IMPORTANT WARNING:
  Self-signed certificates do NOT eliminate OS trust prompts by default.
  - Windows SmartScreen will still show an unknown-publisher warning until signed
    with a trusted CA / EV certificate (or users manually trust the cert).
  - macOS Gatekeeper will still warn until signed with an Apple Developer ID
    certificate and notarized by Apple.

Never commit these files or their password to git.

GitHub Actions secret setup (encode without line wraps):
  BASE64_CERT="\$(base64 < "${P12_PATH}" | tr -d '\\n')"

  # Shared fallback (used when platform-specific secrets are unset):
  gh secret set CSC_LINK --body "\$BASE64_CERT"
  gh secret set CSC_KEY_PASSWORD   # paste password when prompted

  # Optional platform-specific overrides:
  gh secret set WIN_CSC_LINK --body "\$BASE64_CERT"
  gh secret set WIN_CSC_KEY_PASSWORD
  gh secret set MAC_CSC_LINK --body "\$BASE64_CERT"
  gh secret set MAC_CSC_KEY_PASSWORD

Local signed build example:
  export CSC_LINK="file://${P12_PATH}"
  export CSC_KEY_PASSWORD="<your-password>"
  export LECTOR_SIGNING_STATUS="self_signed"
  pnpm --filter @lector/desktop dist:mac   # or dist:win
EOF
