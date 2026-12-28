# Prebuilt images on GitHub Container Registry

[Ghostlight](../README.md) · [Documentation](README.md) · [Installation](install.md)

For a fresh private installation, the upcoming [install wizard](install.md#install-with-the-wizard) combines the pinned images and your settings in one Compose file. For a manual installation of [Ghostlight 0.1.0 Beta 11](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.11), use the matching files below. Check the release notes for availability of the AMD64 and ARM64 images.

**Beta 3 installs and rollbacks.** The `epicweb-*` images have been retired. Use the [standalone Compose file](https://github.com/wjrus/ghostlight/releases/download/v0.1.0-beta.3/docker-compose.yml) to build [Beta 3](https://github.com/wjrus/ghostlight/releases/tag/v0.1.0-beta.3) from source. If you already have the Beta 3 source tree, remove `docs/compose.ghcr.yaml` from `COMPOSE_FILE`, [keep the same project and storage](install.md#upgrading-an-existing-installation) and run `docker compose up --build --detach --wait`. Replacing the IRC service or engine reconnects your networks.

## Install from a published tag

Use this path to skip building on a small server. You need Docker Compose 2.24.4 or newer and a tag from a successful publication. Choose a version from the release notes or use `sha-` followed by the full 40-character Git commit ID. There is no default `latest` tag.

1. For Beta 11, save [compose.yaml](https://raw.githubusercontent.com/wjrus/ghostlight/v0.1.0-beta.11/compose.yaml) and [docs/compose.ghcr.yaml](https://raw.githubusercontent.com/wjrus/ghostlight/v0.1.0-beta.11/docs/compose.ghcr.yaml), keeping the second file in `docs/`. For any other tag, get both files **from that exact revision**.
2. In a new installation, put the following two lines in `.env` alongside `compose.yaml`. For a different release, change the tag and both Compose files together. On Windows use `;` between file paths. For a fork set `GHOSTLIGHT_IMAGE_PREFIX=owner/repository` in lowercase, without the registry or service suffix.

   ```dotenv
   COMPOSE_FILE=compose.yaml:docs/compose.ghcr.yaml
   GHOSTLIGHT_IMAGE_TAG=v0.1.0-beta.11
   ```

3. Confirm that every image points to the expected registry and revision. Pull the images before starting. The default installation pulls three distinct images.

   ```sh
   docker compose config --images
   docker compose pull &&
     docker compose up --no-build --detach --wait
   docker compose ps
   ```

4. On first installation only, create the owner in a private interactive terminal with `docker compose exec web node server/owner.ts --create`. Open [localhost:8787](http://localhost:8787) or [connect remotely](install.md#connect-over-ssh).

The override removes all builds. It keeps the base stack’s private sockets, writable volumes, health checks and sandboxing. Add [Unraid](unraid.md) **after** the image override. If using [Nginx Proxy Manager for remote access](lan.md), a [managed proxy](cloud.md) or [Cloudflare Tunnel](cloudflare.md), put that file last.

| Service | Default GHCR repository |
| --- | --- |
| EPIC5 interpreter | `ghcr.io/wjrus/ghostlight-engine` |
| IRC connections and storage | `ghcr.io/wjrus/ghostlight-irc` |
| Browser, authentication and API | `ghcr.io/wjrus/ghostlight-web` |
| Optional split frontend | `ghcr.io/wjrus/ghostlight-frontend` |

The fourth image runs only with the `frontend` profile. These images cover the private owner installation. To [host a community](../demo/README.md#start-a-server-from-your-settings), also check out the matching source revision and build the separate public project. The public gateway, IRC daemon and optional Friends service are outside this image set.

## Upgrade or roll back

For a single unchanged wizard file, [check it for updates in the wizard](install.md#upgrade-a-wizard-installation). Its image tags are pinned directly in the YAML. The steps below apply to the manual two-file installation.

[Pin the existing Compose project name](install.md#upgrading-an-existing-installation) and keep the Compose files, previous tag and [backups](install.md#back-up-and-restore). Read the [changelog](../CHANGELOG.md) before switching, especially for changes to data retention.

**Before replacing the old files for Beta 11**, [retire the old `lab` container](install.md#upgrade-manually) in each project that has one. Keep all volumes. Update both Compose files and `GHOSTLIGHT_IMAGE_TAG` together. Repeat step 3 and confirm you can sign in. Expect IRC to reconnect. Avoid automatic per-container updates that mix versions.

If a pull fails, keep the running stack and check the repository prefix, tag and [package visibility](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry). Public images support anonymous pulls. For private packages use Docker’s credential store. Keep tokens out of `.env`. If an update fails after startup, restore the matching files and previous tag, check data compatibility and repeat step 3. Never delete volumes to resolve a pull error.

## Publish from a fork or the upstream repository

Pushing a new version tag starts the [Build container images workflow](../.github/workflows/images.yml) automatically, including for prereleases. Branch pushes and edits to existing tags or release notes do not publish images. Publish the GitHub release after verifying the images. Updating a running server is a separate operation.

1. Review the commit, run [the test suite](development.md#verify) and check the [redistribution notes](licenses.md#container-distribution). Ensure Actions is enabled and repository policy allows writing packages.
2. Push the tested commit to `main`, then push its tag using `v` followed by the version in both `package.json` files. The workflow checks the Compose configurations and native integration. Before signing in to GHCR, it checks that the tag matches the package versions and points to the exact build commit in the history of `main`.
3. Wait for the [multi-platform build](https://docs.docker.com/build/ci/github-actions/multi-platform/) to finish. It publishes all four Linux AMD64 and ARM64 images under both the version and `sha-<full-commit-id>` tags. The run summary prints the version after inspecting the manifests. A failed run can leave a partial set of images. Rerun the failed workflow before distributing the tag.
4. Check the visibility of each package. [GitHub package visibility](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility) is separate from the repository’s visibility. Before announcing a public tag, test all four pulls without registry credentials and complete a fresh installation using that revision.
5. After publishing the upstream release, [refresh the install wizard](../site/README.md#update-the-wizard-release) with the verified public commit.

For a manual build, choose **Actions → Build container images → Run workflow**. Leave **Publish** off for a build that only populates the builder cache. On `main`, check **Publish** to publish the commit SHA tag. Check **Also tag** to include the version tag when it already points at that same commit.

For a local build check, run the following from the repository root on a [multi-platform builder](https://docs.docker.com/build/building/multi-platform/). It leaves the results in the builder cache.

```sh
scripts/verify-compose
for target in engine irc web frontend; do
  docker buildx build --platform linux/amd64,linux/arm64 \
    --target "$target" --output type=cacheonly . || break
done
```
