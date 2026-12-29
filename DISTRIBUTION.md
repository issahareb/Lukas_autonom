# Release, sources and notices

The default for L.U.K.A.S. project code is AGPL-3.0-only. Preserve LICENSE, NOTICE and the
applicable third-party notices. A successful build checks technical evidence.
It cannot establish ownership, permissions for a second license, media rights
or permission to remove attribution.

## Choosing the right package

| Use | License for original project code |
|---|---|
| Embed the [portable modules](lib/lukas-core/PORTABLE.md) in your own product | [Apache-2.0](lib/lukas-core/LICENSE) with [Core NOTICE](lib/lukas-core/NOTICE) |
| Use original files in lib/lukas-core separately | Apache-2.0. Check imported dependencies separately |
| Run or distribute the full Personal or Enterprise application | [AGPL-3.0-only](LICENSE) with [application NOTICE](NOTICE) |

The two workspace adapters for the database and model client remain AGPL.
The portable build omits modules that need them and does not bundle npm
dependencies. A combined application does not become Apache-licensed by
importing the Core. Earlier grants remain in effect. Third-party terms,
trademarks and media rights are unchanged.

Apache-2.0 permits proprietary integrations. Section 3 grants patent rights
only for the claims described there and includes a termination provision.
Follow section 4 when redistributing, including for notices and changed files.
No in-product credit line is required by the standalone Core. Paid hosting
and support are possible under the AGPL. Under section 13, modified network
applications must prominently offer their corresponding source to remote
users at no charge. Charging for access does not remove that obligation.

## Running with video

Docker and Enterprise install Debian's FFmpeg by default. The Nixpacks and
Railpack configurations request the system package for Railway. For a native npm installation,
install FFmpeg with FFprobe in the same directory. Put FFmpeg on PATH or set FFMPEG_BIN to
an absolute executable path. An invalid explicit setting stops frame extraction
with a visible diagnostic. An empty setting uses PATH. No runtime downloader
is used. See [video and audio analysis](docs/engineering/VIDEO-ANALYSIS.md) for model selection, request counts and timeouts.

For a separate installation that supplies its own binary, build with
`docker build --build-arg LUKAS_VIDEO=external -t lukas-external .`.
Mount both executables and any required runtime libraries, and set
FFMPEG_BIN inside the container. Without these programs the chat cannot analyze videos. Do not mount the Docker socket or pass an untrusted executable.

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

## Customer deployments

For the unmodified public repository, Railway supplies the revision through
RAILWAY_GIT_COMMIT_SHA. For a different repository, set LUKAS_SOURCE_URL
before building. A private Git URL cannot serve customers without access.
Use a release-specific URL and check the archive contents separately.

For a customer build, set LUKAS_REQUIRE_PINNED_SOURCE=1 to reject missing
revision metadata and moving GitHub branch links. Both Compose files read
the build arguments from the shell or the Compose interpolation file.
For an unmodified, clean upstream checkout, run:

```sh
SOURCE_COMMIT="$(git rev-parse HEAD)" LUKAS_REQUIRE_PINNED_SOURCE=1 \
  docker compose -f compose.enterprise.yaml build enterprise
```

For modifications, replace SOURCE_COMMIT with LUKAS_SOURCE_URL pointing
to your complete release. The check cannot verify an external archive's
contents or availability. Without strict mode or metadata, local archive
builds still use main for development. Check /licenses.txt before and after
login and offer that link in each enabled chat channel.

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
