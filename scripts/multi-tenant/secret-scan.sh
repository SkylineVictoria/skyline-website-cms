#!/bin/bash
# Before a push: looks for secrets, logins and dumps in what is about to be pushed (the repository is public).
base=${1:-$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || echo live/main)}
files=$(git diff --name-only "$base"...HEAD)
bad=$(echo "$files" | grep -E '(^|/)\.env($|\.)|\.(pem|key|p12|pfx|dump|bak)$|logins|security-notes' | grep -v '\.env\.example')
[ -n "$bad" ] && { echo "$bad"; echo "REFUSED: a file that must not be pushed"; exit 1; }
hit=$(git diff "$base"...HEAD | grep '^+' | grep -nE 'eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9]{10,}|sk_(live|test)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9]{10,}|sbp_[a-f0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|(password|passwd|secret)["'"'"' ]*[:=] *["'"'"'][^"'"'"' ]{8,}["'"'"']' | cut -c1-160)
[ -n "$hit" ] && { echo "$hit"; echo "CHECK: possible secret above"; exit 1; }
echo "secret scan: clean ($(echo "$files" | grep -c .) files against $base)"
