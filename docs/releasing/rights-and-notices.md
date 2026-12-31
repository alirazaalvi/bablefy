# Bablefy rights and notices

## Scope and decision

The maintainer confirmed authority to release the first-party code, contributions, SDKs and artwork under the following licenses on 2026-12-25. This records the maintainer's statement. It does not certify third-party ownership or sign off on a future archive.

| Material | License | What ships with it |
| --- | --- | --- |
| First-party platform, server, web UI, documentation and tooling outside the client directories | [Apache-2.0](../../LICENSE) | LICENSE, NOTICE and applicable third-party notices |
| [CLI](../../cli/LICENSE) and [SDKs](../../sdk/LICENSE) | MIT | The included MIT copyright and permission notice in each client distribution |
| Dependencies and vendor files | Their own terms | The applicable texts, notices, attribution and source information from the release inventory |

Bablefy can be self-hosted, modified, redistributed or offered as a paid service. Other operators can also offer competing hosted versions. Neither first-party license requires publication of server modifications solely because users interact with a service over a network. When distributing the platform or its derivatives, follow [Apache section 4](https://www.apache.org/licenses/LICENSE-2.0), including the license copy, relevant notices and identification of modified files. Section 3 describes the contributor patent grant and its termination conditions. Section 6 limits use of names and trademarks. The client license permits inclusion in proprietary applications subject to [the MIT notice condition](https://opensource.org/license/mit).

Future hosted subscription terms, support commitments and privacy policies apply to the managed service. Keep them separate from the open-source licenses. No paid plan or provider account is required to exercise the rights those licenses grant. See the [Open Source Initiative FAQ on commercial use](https://opensource.org/faq).

## Flagged terms

The [review register](terms-review.csv) identifies each of the 31 locked versions by name, license, archive digest and treatment. Apply these instructions to the actual distribution. Development tools can be present in a developer image even if they do not appear in the browser bundle.

| Treatment | Count | Review and release action |
| --- | ---: | --- |
| lightning | 24 | Lightning CSS and its native builds at 1.32.0 and 1.33.0. Preserve MPL notices. For distributed executables include directions for obtaining the corresponding covered source, including changes to covered files. Check each shipped platform build. |
| axe | 1 | axe-core 4.14.0 is a development test dependency. If distributed, preserve LICENSE and LICENSE-3RD-PARTY.txt and follow the same MPL source procedure. |
| data | 1 | caniuse-lite 1.0.30001806. If data is distributed, credit [Can I use](https://caniuse.com/) and its contributors, provide the source and CC BY 4.0 link, retain supplied notices and indicate edits, including extraction or conversion. |
| python | 1 | argparse 2.0.1. Preserve the full package LICENSE with the historical agreements and argparse.js notices for the Python Software Foundation and argparse.js authors. Describe derivative changes and avoid endorsement claims. |
| blueoak | 1 | minimatch 10.2.6. Provide the license text or its URL to recipients of copies, including modified copies. Preserve the package LICENSE.md. |
| unlicense | 2 | isbot 5.2.1 and postgres 3.4.9. Retain the supplied dedication and warranty disclaimer for provenance. Use the pinned UNLICENSE for postgres. |
| victory | 1 | victory-vendor 36.9.2 declares MIT AND ISC. Include both sets of terms. Retain the [Victory, D3, Internmap and quickselect notices](notices/victory-vendor-36.9.2.txt). |

Review references include [MPL 2.0 sections 3.1–3.4](https://www.mozilla.org/en-US/MPL/2.0/), the [MPL FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/), [CC BY 4.0 section 3](https://creativecommons.org/licenses/by/4.0/legalcode.en), [Python-2.0](https://spdx.org/licenses/Python-2.0.html), [Blue Oak 1.0.0](https://blueoakcouncil.org/license/1.0.0), [Unlicense](https://unlicense.org/) and [ISC](https://spdx.org/licenses/ISC.html). The actual archive texts take precedence over this checklist.

## Supplemental evidence for 34 package versions

The [supplemental index](upstream-licenses.csv) pins the contents of each local notice. These entries supplement the 82 existing upstream records. They do not all have the same evidentiary strength.

- Six MIT notices came from package READMEs for agent-base, http-proxy-agent, https-proxy-agent, imurmurhash, pg-types and pgpass. esrecurse carries its BSD notice in the source header.
- All 15 Rolldown bindings declare MIT. Their upstream v1.2.1 license matched the locked rolldown package byte for byte. The shared notice includes its THIRD-PARTY-LICENSE. Check linked native components separately before shipping binaries.
- Tailwind Oxide WASM and Victory use tagged upstream texts with nested package notices. postgres uses its npm gitHead and UNLICENSE.
- brocli, HumanFS types and drizzle-orm declare Apache-2.0. The supplied terms come from the project or sibling packages as labeled. They do not establish the absence of additional release-specific notices.
- keyv and natural-compare supply author or copyright attribution and declare MIT. The MIT terms for those packages, @tybys/wasm-util, react-remove-scroll-bar, stackback and drizzle-kit are standard text paired with the published metadata. The stackback notice also retains the V8 header. Where original copyright statements are missing, confirm the attribution before redistributing those artifacts.
- **Hold distribution of drizzle-kit itself.** Its npm manifest declares MIT. The [repository license at the corresponding tag](https://raw.githubusercontent.com/drizzle-team/drizzle-orm/15454dbe49d827c6081f3d0231e2e7985e517295/LICENSE) is Apache-2.0. Preserve both records and exclude the tool from distributed artifacts until clarified. A dependency reference in a manifest does not bundle the package.

## Approval boundary

First-party license selection and rights confirmation are recorded. The archive review is still open. Inspect the final source, browser, Worker, container and client outputs separately. Verify source availability where required, resolve applicable attribution gaps, include the appropriate evidence, and check third-party assets and transitive native dependencies. Only a maintainer reviewing that exact candidate should attest to rights and notices in [the release workflow](README.md). Private reporting is a separate check. This document does not supply either release flag.
