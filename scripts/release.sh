#!/usr/bin/env bash
# MIT License - Copyright (c) fintonlabs.com
#
# The only thing in this repository that ships anything.
#
# Releases are built here rather than in CI, because signing and notarising need
# the Developer ID certificate and the notarytool keychain profile, and those
# live on this machine. A build from anywhere else is ad-hoc signed, which tells
# whoever downloads it that the application is damaged.
#
#   scripts/release.sh 0.2.0
#   scripts/release.sh 0.2.0 --dry-run          # everything except tag and publish
#   scripts/release.sh 0.2.0 --notes NOTES.md   # release body; otherwise generated
#
# It refuses rather than guesses: a dirty tree, a version that already exists, a
# failing test, an app that cannot start away from this checkout, or an
# unnotarised disk image all stop it before anything becomes visible.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

VERSION="" ; DRY_RUN=0 ; NOTES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --notes)   shift; NOTES="$1" ;;
    *) [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] && VERSION="$1" ;;
  esac
  shift
done

red()   { printf '\033[31m%s\033[0m' "$1"; }
green() { printf '\033[32m%s\033[0m' "$1"; }
dim()   { printf '\033[2m%s\033[0m'  "$1"; }
step()  { printf '\n%s %s\n' "$(green ▸)" "$1"; }
die()   { printf '\n%s %s\n' "$(red ✗)" "$1" >&2; [ $# -gt 1 ] && printf '%s\n' "$(dim "  $2")" >&2; exit 1; }

[ -n "$VERSION" ] || die "no version given" "scripts/release.sh 0.2.0 [--dry-run] [--notes file]"
[ -z "$NOTES" ] || [ -f "$NOTES" ] || die "notes file not found: $NOTES"

PROFILE="${NOTARY_KEYCHAIN_PROFILE:-notarytool}"
OUT="release"
APP="$OUT/mac-universal/Ostler.app"
DMG="$OUT/Ostler-$VERSION.dmg"

# ---- refuse before building anything ---------------------------------------

step "Checking the tree is clean"
[ -z "$(git status --porcelain)" ] || \
  die "the working tree has uncommitted changes" \
      "a release must correspond to a commit, or nobody can tell what shipped"

BRANCH=$(git rev-parse --abbrev-ref HEAD)
[ "$BRANCH" = "main" ] || printf '%s\n' "$(dim "  on $BRANCH, not main: continuing, but this is unusual")"

step "Checking the version is new"
git fetch --tags --quiet origin
if git tag --list | grep -qx "v$VERSION"; then die "v$VERSION already exists as a tag" "pick a later version"; fi

step "Checking the signing identity is present"
IDENTITY="$(security find-identity -v -p codesigning 2>/dev/null \
  | grep "Developer ID Application" | head -1 | sed -E 's/.*"(.*)"/\1/')"
[ -n "$IDENTITY" ] || \
  die "no Developer ID certificate in the keychain" \
      "without it the build is ad-hoc signed and cannot be distributed"

# Checked now rather than after the build, because the failure is the same
# either way and finding out early costs nothing. A 403 here is the Apple
# developer agreement or membership, not this machine.
step "Checking notarytool credentials"
xcrun notarytool history --keychain-profile "$PROFILE" >/dev/null 2>&1 || \
  die "notarytool refused the keychain profile '$PROFILE'" \
      "xcrun notarytool store-credentials \"$PROFILE\" --apple-id <id> --team-id <team>  (or: the developer agreement needs accepting)"

# ---- prove it works before making it visible -------------------------------

step "Running the tests"
npm test >/dev/null 2>&1 || die "npm test failed" "a release with failing tests is not a release"

step "Setting the version to $VERSION"
# A dry run has to leave the tree exactly as it found it, or the next one
# sees a dirty tree and refuses.
[ "$DRY_RUN" = "1" ] && trap 'git checkout -- package.json package-lock.json site/index.html 2>/dev/null || true' EXIT
npm version "$VERSION" --no-git-tag-version --allow-same-version >/dev/null

# The landing page bakes in a direct link to this release's disk image so the download works with
# no JavaScript; point every versioned link at it. Pages redeploys when the commit lands.
sed -i '' -E \
  -e "s|releases/download/v[0-9.]+/Ostler-[0-9.]+\.dmg|releases/download/v$VERSION/Ostler-$VERSION.dmg|g" \
  -e "s|releases/tag/v[0-9.]+|releases/tag/v$VERSION|g" \
  -e "s|(dl-ver(sion)?\">)[0-9.]+|\1$VERSION|g" site/index.html
grep -q "Ostler-$VERSION.dmg" site/index.html || die "could not set the download link in site/index.html"

step "Building and signing"
/bin/rm -rf "$OUT"
npm run app:build 2>&1 | grep -v "duplicate dependency references" | sed 's/^/  /'
[ -d "$APP" ] || die "$APP was not produced"
codesign --verify --deep --strict "$APP" || die "the app's signature does not verify"

# Every other check here runs on the one Mac a release is never for. Start a
# copy with none of this machine around it: no shell PATH, an empty home, away
# from the checkout. A copy, because a bundle that has been launched cannot be
# stapled afterwards.
step "Starting a copy away from this checkout"
SMOKE_DIR=$(mktemp -d)
ditto "$APP" "$SMOKE_DIR/Ostler.app"
mkdir "$SMOKE_DIR/home"
SMOKE_OUT=$(cd / && env -i HOME="$SMOKE_DIR/home" PATH=/usr/bin:/bin OSTLER_SMOKE=1 \
  OSTLER_HOME="$SMOKE_DIR/home/.ostler" OSTLER_PORT=47917 \
  "$SMOKE_DIR/Ostler.app/Contents/MacOS/Ostler" 2>&1 || true)
/bin/rm -rf "$SMOKE_DIR"
case "$SMOKE_OUT" in
  *OSTLER_SMOKE_OK*) echo "  backend started and the interface drew" ;;
  *) die "the packaged app did not start cleanly" "$(printf '%s' "$SMOKE_OUT" | tail -3)" ;;
esac

# The app and the disk image each need their own ticket: the image does not
# inherit the app's. Notarise the app first so that the copy a user drags into
# /Applications carries a stapled ticket and passes Gatekeeper offline.
step "Notarising the app"
ditto -c -k --keepParent "$APP" "$OUT/Ostler-$VERSION.zip"
xcrun notarytool submit "$OUT/Ostler-$VERSION.zip" --keychain-profile "$PROFILE" --wait 2>&1 | sed 's/^/  /' | tee "$OUT/notary-app.log"
grep -q "status: Accepted" "$OUT/notary-app.log" || \
  die "Apple did not accept the app" "xcrun notarytool log <id> --keychain-profile $PROFILE"
xcrun stapler staple "$APP" >/dev/null || die "could not staple the app"
/bin/rm "$OUT/Ostler-$VERSION.zip"

step "Building the disk image"
STAGING="$OUT/staging"
mkdir -p "$STAGING"
ditto "$APP" "$STAGING/Ostler.app"
ln -s /Applications "$STAGING/Applications"
# The volume carries the version: macOS refuses writes under a /Volumes name an
# app was once launched from, so a bare "Ostler" breaks the next release.
hdiutil create -volname "Ostler $VERSION" -srcfolder "$STAGING" -ov -format UDZO -quiet "$DMG"
/bin/rm -rf "$STAGING"

# Order is sign, notarise, staple. Signing after stapling destroys the ticket.
codesign --force --timestamp --sign "$IDENTITY" "$DMG"

step "Notarising the disk image"
xcrun notarytool submit "$DMG" --keychain-profile "$PROFILE" --wait 2>&1 | sed 's/^/  /' | tee "$OUT/notary-dmg.log"
grep -q "status: Accepted" "$OUT/notary-dmg.log" || \
  die "Apple did not accept the disk image" "xcrun notarytool log <id> --keychain-profile $PROFILE"
xcrun stapler staple "$DMG" >/dev/null || die "could not staple the disk image"

# ---- verify the artifact, not the intention --------------------------------

step "Verifying what a download will see"
xcrun stapler validate "$DMG" >/dev/null 2>&1 || die "$DMG has no notarisation ticket stapled"

ASSESSMENT=$(spctl -a -vvv -t open --context context:primary-signature "$DMG" 2>&1 || true)
case "$ASSESSMENT" in
  *"Notarized Developer ID"*) echo "  $(basename "$DMG"): Gatekeeper accepts it" ;;
  *) die "Gatekeeper does not accept $(basename "$DMG")" "$ASSESSMENT" ;;
esac

MNT=$(hdiutil attach -nobrowse -readonly "$DMG" | grep Volumes | awk -F'\t' '{print $NF}')
ASSESSMENT=$(spctl -a -vvv -t exec "$MNT/Ostler.app" 2>&1 || true)
STAPLED=$(xcrun stapler validate "$MNT/Ostler.app" 2>&1 | tail -1)
hdiutil detach "$MNT" -quiet
case "$ASSESSMENT" in
  *"Notarized Developer ID"*) echo "  Ostler.app inside it: Gatekeeper accepts it" ;;
  *) die "Gatekeeper does not accept the app inside the image" "$ASSESSMENT" ;;
esac
case "$STAPLED" in
  *"worked"*) echo "  Ostler.app inside it: ticket stapled" ;;
  *) die "the app inside the image has no stapled ticket" "$STAPLED" ;;
esac

if [ "$DRY_RUN" = "1" ]; then
  printf '\n%s %s is built and verified. Nothing was tagged or published.\n  %s\n\n' \
    "$(green ✓)" "$VERSION" "$(dim "artifact: $DMG; tree left untouched")"
  exit 0
fi

# ---- only now does any of it become visible --------------------------------

step "Committing, tagging and publishing"
if [ -n "$(git status --porcelain)" ]; then
  git add package.json package-lock.json site/index.html
  git commit -q -m "Release $VERSION"
fi
git push -q origin "$BRANCH"
git tag -a "v$VERSION" -m "Ostler $VERSION"
git push -q origin "v$VERSION"

NOTES_ARG=(--generate-notes)
[ -n "$NOTES" ] && NOTES_ARG=(--notes-file "$NOTES")

gh release create "v$VERSION" "$DMG" --title "Ostler $VERSION" "${NOTES_ARG[@]}"

printf '\n%s Ostler %s published.\n\n' "$(green ✓)" "$VERSION"
