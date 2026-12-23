# Bablefy dependency license audit

Reviewed 2026-12-23 against e58c80d. Publication still needs human review of distribution contents, notices and first-party rights.

## Platform

The [inventory](dependency-licenses.csv) covers all 696 resolution entries in bun.lock, deduplicated to 676 package versions. There are 56 direct runtime, 28 direct development and 592 other versions. The audit includes optional and platform-specific builds. It checks SHA-512 before reading package names, versions, declared licenses and root license or notice files. It does not execute packages. The lockfile describes a release candidate. Installed versions can differ, for example local input-otp 1.5.0 versus locked 1.4.2. Use a clean frozen installation for release.

All 676 declared licenses. The largest groups are MIT (568), ISC (30), Apache-2.0 (27), MPL-2.0 (25), BSD-2-Clause (10) and BSD-3-Clause (9). No manifest declared GPL or AGPL. This does not exclude embedded third-party code.

- 560 archives included root license text. Of the 116 flagged `locate-text`, 82 have [supplemental evidence](upstream-licenses.csv) with source commit and SHA-256. These include the direct runtime dependencies embla-carousel-react and input-otp. The other 34 rows have blank source fields. Determine which are redistributed and obtain the applicable notices before sign-off. Fifteen are platform variants of Rolldown. Do not assume a parent package's license covers every bundled component.
- 31 rows carry `review-terms`. Check the distribution of Lightning CSS and axe-core (MPL-2.0), caniuse-lite data (CC-BY-4.0), argparse (Python-2.0), minimatch (BlueOak-1.0.0), isbot and postgres (Unlicense), and tslib (0BSD). Preserve both sets of terms for victory-vendor (MIT AND ISC). These flags prioritize manual review. Two rows have both flags.
- Check final browser, Worker and container outputs for embedded code, data, fonts, images and base image notices. The archive inventory cannot identify every file shipped by a bundler.

## CLI and SDKs

The [client manifest hashes](client-manifests.json) bind this review to the inspected manifests. For Java and Kotlin the Maven Central POMs declared Apache-2.0 for jackson-databind 2.17.2, kotlinx-coroutines-core and kotlinx-coroutines-test 1.9.0, kotlinx-serialization-json 1.7.3 and kotlin-test 2.0.21. JUnit Jupiter 5.10.3 declares EPL-2.0 for tests. NuGet package metadata declared MIT for Microsoft.NET.Test.Sdk 17.10.0 and Apache-2.0 for xunit 2.9.0 and xunit.runner.visualstudio 2.8.2.

The locally installed Angular, Vue and React peers declare MIT, RxJS Apache-2.0 and tslib 0BSD. The CLI, JS core, Python, Ruby, Go, PHP, Swift and .NET library manifests declare no additional external runtime packages beyond language or platform requirements. Python uses setuptools for builds. Framework ranges, native build tools and transitive SDK dependency graphs are not pinned by the root lockfile. Resolve and review them for each shipping target.

## Repeat the audit

Run `python3 scripts/audit-licenses.py --output /tmp/bablefy-license-evidence` from the repository root with Python 3 and curl. The directory receives the inventory, archive texts and supplemental texts. Keep it outside the checkout. The source release workflow includes this evidence beside the source archive. It is an input to the final attribution review.

After a dependency update, run with `--update` to refresh the inventory. Check the diff. For missing texts, compare the exact npm version's dist.integrity to the lock, use its gitHead and repository to locate the license, then record the pinned URL and SHA-256 or leave both blank for review. Keep rows in inventory order. Review client manifest changes and update their SHA-256 values with `shasum -a 256`. Repeat without `--update`. A changed inventory, unverifiable download or changed supplemental hash stops the release. Approval remains bound to the reviewed commit.
