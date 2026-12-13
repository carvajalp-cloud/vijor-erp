#!/usr/bin/env bash
# O2: the Vijor private CA and the two certificates of the núcleo ↔ apps hop (spec 2026-12-12 §6, §8).
#   mtls-certs.sh <out-dir> [days]
# Writes into <out-dir> (created, mode 700):
#   ca.key ca.crt                 the CA: ca.key goes to the owner's vault (OneDrive _acceso-ssh) and is then deleted
#                                 from the server; ca.crt goes to both VMs
#   server.key server.crt         the edge (núcleo): SAN = nucleo.vijor.internal, the name the door asks for
#   client.key client.crt         the door (apps VM): CN = vijor-puerta, clientAuth only
# Prints names and fingerprints only, never key material. Renewal: run again with the same CA (CA_DIR=<dir with
# ca.key ca.crt>) before the leaf certificates expire (default 825 days); the edge and the door reload on restart.
set -euo pipefail
OUT="${1:?usage: mtls-certs.sh <out-dir> [days]}"
DAYS="${2:-825}"
umask 077
mkdir -p "$OUT"
cd "$OUT"

if [ -n "${CA_DIR:-}" ]; then
  cp "$CA_DIR/ca.key" "$CA_DIR/ca.crt" .
elif [ ! -f ca.key ]; then
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out ca.key
  openssl req -x509 -new -key ca.key -sha256 -days 3650 -subj "/O=Vijor Networks/CN=Vijor puerta CA" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" -out ca.crt
fi

leaf() { # name subject ext
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$1.key"
  openssl req -new -key "$1.key" -subj "$2" -out "$1.csr"
  printf '%s\n' "$3" > "$1.ext"
  openssl x509 -req -in "$1.csr" -CA ca.crt -CAkey ca.key -CAcreateserial -sha256 -days "$DAYS" -extfile "$1.ext" -out "$1.crt" 2>/dev/null
  rm -f "$1.csr" "$1.ext"
}
leaf server "/O=Vijor Networks/CN=nucleo" \
  "basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=DNS:nucleo.vijor.internal"
leaf client "/O=Vijor Networks/CN=vijor-puerta" \
  "basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=clientAuth"
rm -f ca.srl
openssl verify -CAfile ca.crt server.crt client.crt
for f in ca server client; do printf '%s  %s  until %s\n' "$f.crt" "$(openssl x509 -in $f.crt -noout -fingerprint -sha256 | cut -d= -f2)" "$(openssl x509 -in $f.crt -noout -enddate | cut -d= -f2)"; done
