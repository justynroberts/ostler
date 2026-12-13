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
# One app and one disk image per Mac architecture (half the size of a universal build each), plus
# unsigned Windows and Linux builds that ride along in the same release.
ARCHS="arm64 x64"
app_for() { [ "$1" = "arm64" ] && echo "$OUT/mac-arm64/Ostler.app" || echo "$OUT/mac/Ostler.app"; }
dmg_for() { echo "$OUT/Ostler-$VERSION-$1.dmg"; }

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
  -e "s|releases/download/v[0-9.]+/Ostler-[0-9.]+([-.])|releases/download/v$VERSION/Ostler-$VERSION\1|g" \
  -e "s|releases/tag/v[0-9.]+|releases/tag/v$VERSION|g" \
  -e "s|(dl-ver(sion)?\">)[0-9.]+|\1$VERSION|g" site/index.html
grep -q "Ostler-$VERSION-arm64.dmg" site/index.html || die "could not set the download links in site/index.html"

step "Building and signing"
/bin/rm -rf "$OUT"
npm run app:build 2>&1 | grep -v "duplicate dependency references" | sed 's/^/  /'
for ARCH in $ARCHS; do
  APP=$(app_for "$ARCH")
  [ -d "$APP" ] || die "$APP was not produced"
  codesign --verify --deep --strict "$APP" || die "the $ARCH app's signature does not verify"
  lipo -archs "$APP/Contents/MacOS/Ostler" | grep -qw "$([ "$ARCH" = x64 ] && echo x86_64 || echo arm64)" || die "the $ARCH app holds the wrong architecture"
done

# Every other check here runs on the one Mac a release is never for. Start a
# copy with none of this machine around it: no shell PATH, an empty home, away
# from the checkout. A copy, because a bundle that has been launched cannot be
# stapled afterwards. The Intel build runs under Rosetta when it is installed.
smoke() {
  local ARCH="$1" PREFIX=()
  [ "$ARCH" = "x64" ] && [ "$(uname -m)" = "arm64" ] && PREFIX=(arch -x86_64)
  SMOKE_DIR=$(mktemp -d)
  ditto "$(app_for "$ARCH")" "$SMOKE_DIR/Ostler.app"
  mkdir "$SMOKE_DIR/home"
  SMOKE_OUT=$(cd / && env -i HOME="$SMOKE_DIR/home" PATH=/usr/bin:/bin OSTLER_SMOKE=1 \
    OSTLER_HOME="$SMOKE_DIR/home/.ostler" OSTLER_PORT=47917 \
    "${PREFIX[@]}" "$SMOKE_DIR/Ostler.app/Contents/MacOS/Ostler" 2>&1 || true)
  /bin/rm -rf "$SMOKE_DIR"
  case "$SMOKE_OUT" in
    *OSTLER_SMOKE_OK*) echo "  $ARCH: backend started and the interface drew" ;;
    *) die "the packaged $ARCH app did not start cleanly" "$(printf '%s' "$SMOKE_OUT" | tail -3)" ;;
  esac
}
step "Starting copies away from this checkout"
smoke arm64
if [ "$(uname -m)" != "arm64" ] || arch -x86_64 /usr/bin/true 2>/dev/null; then
  smoke x64
else
  echo "  $(dim "x64: Rosetta is not installed, so the Intel build was not started here")"
fi

# The app and the disk image each need their own ticket: the image does not
# inherit the app's. Notarise the app first so that the copy a user drags into
# /Applications carries a stapled ticket and passes Gatekeeper offline.
notarise() {
  local FILE="$1" LOG="$2" WHAT="$3"
  xcrun notarytool submit "$FILE" --keychain-profile "$PROFILE" --wait 2>&1 | sed 's/^/  /' | tee "$LOG"
  grep -q "status: Accepted" "$LOG" || die "Apple did not accept $WHAT" "xcrun notarytool log <id> --keychain-profile $PROFILE"
}

for ARCH in $ARCHS; do
  APP=$(app_for "$ARCH")
  DMG=$(dmg_for "$ARCH")

  step "Notarising the $ARCH app"
  ditto -c -k --keepParent "$APP" "$OUT/app-$ARCH.zip"
  notarise "$OUT/app-$ARCH.zip" "$OUT/notary-app-$ARCH.log" "the $ARCH app"
  xcrun stapler staple "$APP" >/dev/null || die "could not staple the $ARCH app"
  /bin/rm "$OUT/app-$ARCH.zip"

  step "Building the $ARCH disk image"
  STAGING="$OUT/staging-$ARCH"
  mkdir -p "$STAGING"
  ditto "$APP" "$STAGING/Ostler.app"
  ln -s /Applications "$STAGING/Applications"
  # The volume carries the version: macOS refuses writes under a /Volumes name an
  # app was once launched from, so a bare "Ostler" breaks the next release.
  hdiutil create -volname "Ostler $VERSION" -srcfolder "$STAGING" -ov -format UDZO -quiet "$DMG"
  /bin/rm -rf "$STAGING"
  # Order is sign, notarise, staple. Signing after stapling destroys the ticket.
  codesign --force --timestamp --sign "$IDENTITY" "$DMG"

  step "Notarising the $ARCH disk image"
  notarise "$DMG" "$OUT/notary-dmg-$ARCH.log" "the $ARCH disk image"
  xcrun stapler staple "$DMG" >/dev/null || die "could not staple the $ARCH disk image"

  # ---- verify the artifact, not the intention ------------------------------
  step "Verifying what a download of the $ARCH image will see"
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
    *) die "Gatekeeper does not accept the app inside the $ARCH image" "$ASSESSMENT" ;;
  esac
  case "$STAPLED" in
    *"worked"*) echo "  Ostler.app inside it: ticket stapled" ;;
    *) die "the app inside the $ARCH image has no stapled ticket" "$STAPLED" ;;
  esac
done

# Windows and Linux are built here too, unsigned: there is no Windows certificate, and Linux
# AppImages are not signed by convention. The site says so next to the links.
step "Building for Windows and Linux"
# Separate runs: electron-builder applies --x64/--arm64 to every platform in one command, which
# would make the Windows installer carry both architectures at twice the size.
npx electron-builder --win nsis --x64 --publish never 2>&1 | grep -v "duplicate dependency references" | sed 's/^/  /'
npx electron-builder --linux AppImage --x64 --arm64 --publish never 2>&1 | grep -v "duplicate dependency references" | sed 's/^/  /'
OTHERS=("$OUT/Ostler-$VERSION-setup-x64.exe" "$OUT/Ostler-$VERSION-x86_64.AppImage" "$OUT/Ostler-$VERSION-arm64.AppImage")
for F in "${OTHERS[@]}"; do [ -f "$F" ] || die "$F was not produced"; done

if [ "$DRY_RUN" = "1" ]; then
  printf '\n%s %s is built and verified. Nothing was tagged or published.\n  %s\n\n' \
    "$(green ✓)" "$VERSION" "$(dim "artifacts in $OUT/; tree left untouched")"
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

gh release create "v$VERSION" "$(dmg_for arm64)" "$(dmg_for x64)" "${OTHERS[@]}" --title "Ostler $VERSION" "${NOTES_ARG[@]}"

printf '\n%s Ostler %s published.\n\n' "$(green ✓)" "$VERSION"
