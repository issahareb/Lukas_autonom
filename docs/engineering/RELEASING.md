# Publish a version

A version is a tag on a commit that already passed every check on `main`. Nothing
here runs by itself. The project owner decides when to publish.

For a stable candidate, complete the [compatibility and review record](STABLE-REVIEW.md).

1. Pick a commit on `main` with completed, successful checks. Move the entry in the
   [changelog](../../CHANGELOG.md) from "not published yet" to the date and set the
   same number in `package.json` and `package-lock.json`. After the approved merge,
   wait for all checks on the final commit and record its full SHA and image digest.
2. Before publication, start the
   [release rehearsal](../../.github/workflows/release-rehearsal.yml) with the final
   SHA. It installs the signed image in an empty directory, updates an installation
   with synthetic data and goes back with `LUKAS_ROLLBACK=1 bash install.sh`. It
   checks sign-in, stored data, the restored version and the archived database. An
   update on an isolated copy of a real installation covers what synthetic data
   cannot. Block outbound actions there, retain the previous image and follow
   [updates and recovery](../operations/README.md#updates-and-recovery). If you leave
   it out, say so in the release notes.
3. Tag the commit as `vMAJOR.MINOR.PATCH` using the exact candidate number. The [image workflow](../../.github/workflows/docker.yml)
   builds and signs the image again. Check the versioned image and the installer tag
   `sha-<first seven characters of the commit>` after the build. Verify both
   platform revisions, the digest and Cosign identity. If the digest changed,
   investigate and repeat the rehearsal with the image users will receive.
4. Publish a GitHub release for the tag with the changelog entry. From this moment
   the installer selects it. Leave "pre-release" off, because the installer ignores
   pre-releases.
5. Run the installer without `LUKAS_REF` on a test machine and compare the commit.

## Withdrawal

After owner approval, mark the release as a pre-release. Do not move or reuse
a tag. Check GitHub's latest release and run the current installer in isolation
without `LUKAS_REF`. If an earlier stable release exists, verify that fresh
installs select it and newer installations refuse to downgrade. If none exists,
including after withdrawing the first release, both must stop before Docker
setup. An unavailable API must also stop the installation.

Existing services keep running. Withdrawal does not restore databases or
change manual Compose deployments. Ask operators to download the current script.
Older scripts can fall back to `main` on HTTP 404. Explicit references, including
withdrawn tags and `LUKAS_REF=main`, bypass release selection. Use the paired
local rollback procedure for recovery.

## Hosted deployment

The hosted dashboard currently deploys every merge to `main`. To deploy published
versions only, point the services at a branch that moves with each release. This
needs a decision by the owner, because fixes then wait for the next version.
