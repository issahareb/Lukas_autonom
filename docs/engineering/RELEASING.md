# Publish a version

A version is a tag on a commit that already passed every check on `main`. Nothing
here runs by itself. The project owner decides when to publish.

1. Pick a commit on `main` with completed, successful checks. Move the entry in the
   [changelog](../../CHANGELOG.md) from "not published yet" to the date and set the
   same number in `package.json` and `package-lock.json`. Merge that change.
2. Test an update and the way back on a copy of a real installation:
   `LUKAS_REF=<commit> bash install.sh`, then `LUKAS_ROLLBACK=1 bash install.sh`.
   Test a first installation in an empty directory.
3. Tag the commit as `v0.9.0`. The [image workflow](../../.github/workflows/docker.yml)
   builds and signs the image. Wait until it has finished. The installer needs the
   image `sha-<commit>`, which the build of `main` already published.
4. Publish a GitHub release for the tag with the changelog entry. From this moment
   the installer selects it. Leave "pre-release" off, because the installer ignores
   pre-releases.
5. Run the installer without `LUKAS_REF` on a test machine and compare the commit.

To withdraw a version, mark its release as a pre-release. New installations then get
the version before it. Existing ones keep running. Do not move or reuse a tag.

## Hosted deployment

The hosted dashboard currently deploys every merge to `main`. To deploy published
versions only, point the services at a branch that moves with each release. This
needs a decision by the owner, because fixes then wait for the next version.
