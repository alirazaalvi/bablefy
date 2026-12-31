# Preparing a public source release

The platform uses Apache-2.0. The CLI and all SDKs use MIT. Verify the reporting form in [SECURITY.md](../../SECURITY.md) from an unrelated account.

1. Run the [dependency audit](dependency-audit.md) and `node scripts/verify-reporting.mjs`. Both release workflows require live reporting verification and matching license evidence. Read the [rights confirmation and package review](rights-and-notices.md). Verify the scope of first-party rights, third-party notices, generated SDKs, assets and dependencies. Verify the root LICENSE and NOTICE and the MIT license in every client directory. Check each published archive includes its own license and any applicable third-party notices.
2. Run the [contribution checks](../../CONTRIBUTING.md) and SDK workflows. Check out the reviewed commit under its exact vX.Y.Z tag. Use a fresh checkout. The server and bundled clients are tested together. No compatibility across other versions is implied.
3. In the protected public-release environment, set `RELEASE_APPROVAL` to a JSON object with `commit` (full SHA), `license` (Apache-2.0), `clientLicense` (MIT), `rightsReviewed` and `privateReporting` (both boolean true after verification). Include lowercase SHA-256 values for `licenseHash`, `noticeHash`, `thirdPartyNoticesHash` and `clientLicenseHash` from `shasum -a 256 LICENSE NOTICE THIRD_PARTY_NOTICES.txt cli/LICENSE` in that order. The checker compares every SDK license against the same reviewed MIT text. Restrict write access to reviewers. Changing the candidate requires new review.
4. Run the manual release check against that tag. Locally run `node scripts/check-release-metadata.mjs` with the same environment. Compare release-candidate/manifest.json and source.tar across clean checkouts using the same Git version. The manifest identifies server, client versions, source commit, compatibility and source archive checksum. The archive is the tracked source tree.
5. The check never publishes. Manual npm publication separately reruns the gate. Dry runs are available before approval. Inspect the package contents and check that versions, notices and target registry match the reviewed release.

## Verify hosted and self-hosted output

Run `BABLEFY_BUILD_TARGET=node bun run build` for the Node server and `bun run build` for the Worker. Each build replaces the output directory. After each build, compare the public files before packaging.

```sh
cmp LICENSE .output/public/licenses/LICENSE.txt &&
cmp NOTICE .output/public/licenses/NOTICE.txt &&
cmp THIRD_PARTY_NOTICES.txt .output/public/licenses/THIRD_PARTY_NOTICES.txt
```

Serve the three files under `/licenses/` with the browser assets. The runtime image also carries the original files and review records under `/app`. Compare the contents of the actual release image separately, including base-image packages.

### Collect artifact evidence without publishing

Run the **Release artifact evidence** workflow on the candidate commit. For a local equivalent, use a checkout with the frozen dependencies installed and a working Docker engine.

```sh
bun run build
docker build --tag bablefy:artifact-review .
bash scripts/record-release-artifacts.sh /tmp/bablefy-artifact-evidence bablefy:artifact-review
```

The check compares the notice bytes in the source archive, Worker assets and actual runtime image. It also checks the five npm tarballs for their included licenses. The report records the source commit, local image ID, notice hashes, installed Debian packages and where their copyright files were found. A missing copyright file is a review item. The Node distribution license is recorded separately when present.

Review this evidence alongside the dependency inventory and the contents of the exact candidate being distributed. The check does not attest to rights, approve publication, run private reporting verification or publish anything.
