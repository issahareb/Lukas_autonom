# Release, sources and notices

L.U.K.A.S. project code is AGPL-3.0-only. Preserve LICENSE, NOTICE and the
applicable third-party notices. A successful build checks technical evidence.
It cannot establish ownership, permissions for a second license, media rights
or permission to remove attribution.

## Running with video

Docker and Enterprise install Debian's FFmpeg by default. The Nixpacks and
Railpack configurations request the system package for Railway. For a native npm installation,
install FFmpeg separately. Put the executable on PATH or set FFMPEG_BIN to
an absolute executable path. An invalid explicit setting stops frame extraction
with a visible diagnostic. An empty setting uses PATH. No runtime downloader
is used. The existing limit of eight JPEGs and the analysis timeouts remain.

For a separate installation that supplies its own binary, build with
`docker build --build-arg LUKAS_VIDEO=external -t lukas-external .`.
Mount a compatible executable and any required runtime libraries, and set
FFMPEG_BIN inside the container. Without the program only frame extraction
is unavailable. Do not mount the Docker socket or pass an untrusted executable.

## Access to sources

The dashboard, widget and Enterprise interface link to /licenses.txt.
It includes the project license, notices, component versions, package
archives, source locations and license texts. For an official image, use its
org.opencontainers.image.revision label for the exact revision in
https://github.com/issahareb/Lukas_autonom/tree/COMMIT and replace COMMIT
with that revision. See the Dockerfile and scripts/system-video.sh there.

The standard Debian-based application and Enterprise images carry the
FFmpeg source archives, Debian changes, packaging recipes, license and build
information in /usr/src/lukas/ffmpeg. Extract these files from the exact image
without starting it. Replace IMAGE with the digest used for deployment.

```sh
id=$(docker create IMAGE)
docker cp "$id:/usr/src/lukas" ./lukas-sources
docker rm "$id"
```

Check the hashes in ffmpeg/SHA256SUMS from the image's ffmpeg source
directory. The binary path there refers to /usr/bin/ffmpeg in the image.
Use dpkg-source -x on the .dsc in a Debian build environment to unpack the
source and packaging files. System package and source versions are listed
in packages.tsv. Debian notices live under /usr/share/doc/PACKAGE/copyright.
See https://snapshot.debian.org/package/ for versioned sources. The Node
distribution includes /usr/local/LICENSE. Verify availability and provide
corresponding sources for other covered components when redistributing.
The FFmpeg archive covers FFmpeg itself, not every linked system library.

For a modified deployment, publish the matching complete source, including
changes and build instructions. Set LUKAS_SOURCE_URL to its stable public
HTTPS URL at **build time**. Docker builds accept the same build argument.
Verify the downloadable source as a user. Do not publish secrets, API keys,
private customer data or the contributor register. An upstream link is not
a substitute for the source of your modifications.

## Pre-release checks

Run npm ci from the root, then npm run check:licenses. For the real video
round trip set LUKAS_TEST_VIDEO=1 and install FFmpeg first. Run the application
build and node services/enterprise/build.mjs. Review both generated notice
files, including any upstream fallback texts and copied components.
Unknown license declarations or unverified missing declarations fail the
check. A changed exception needs a review of the exact npm archive and its
LICENSE file before updating scripts/license-evidence.json. Keep the
browser service's standalone LICENSE and NOTICE copies in sync.

For a blocked image, install.sh verifies availability and, when cosign is
present, the signature before touching the installed configuration. Leave
the running service alone until the new digest is available. To install a
reviewed older release set LUKAS_REF to the matching commit. To roll back a
completed installer update with its database backup use LUKAS_ZURUECK=1.
Check the database backup before a rollback. A new image does not change
previously distributed files. Retain the source and notice records for each
earlier digest, including the previous static builds.

## Beiträge und Rechte / Contributor evidence

Vor einer abweichenden Lizenz die betroffenen Dateien und Versionen, Herkunft,
Vertretungsbefugnis, Umfang und Vertragsbeleg vertraulich prüfen. Die lokale
Simulation nutzt fiktive Datensätze. Sie erteilt keine Freigabe und verlangt
keine Unterschrift. Ein nachträglicher Vertrag erfasst frühere Beiträge nur
im vereinbarten Umfang.

Keep evidence outside Git, including contributor authority, versions, scope
and proof of any additional permissions. The offline preview uses synthetic
records. It neither approves merges nor requires contributors to sign an
agreement. Prior contributions must be covered explicitly.
