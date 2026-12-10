# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.2.x (beta) | Yes |
| 0.1.x | No |

## Reporting a vulnerability in LinkVet

Use [GitHub private vulnerability reporting](https://github.com/jhrzic/linkvet/security/advisories/new).

Please do not open a public issue for an undisclosed vulnerability in this project. A maintainer will acknowledge a private report and agree on a fix window before any public write-up.

## What belongs in this repository

Report defects in LinkVet itself. Examples:

- the fetcher can be pointed at a private, loopback, or link-local address
- the tool clones, installs, or executes the target
- a report hides a high-risk signal that the rules already describe
- secrets from the environment are sent somewhere other than the vendor they belong to
- a dependency of this project is compromised

## What does not belong here

LinkVet scans other people's links. A malicious package, domain, or repository is not a vulnerability in this codebase, even when the verdict looks wrong. Report that target to its host: GitHub, npm, PyPI, the domain registrar, or [Google Safe Browsing](https://safebrowsing.google.com/safebrowsing/report_badware/).

## What the tool refuses to do

LinkVet does not clone, install, or execute the target. GitHub checks use the public API and a sample of small text files. npm and PyPI checks use registry metadata only. URL checks refuse private, loopback, and link-local hosts before any request. Optional API keys stay in your environment.

## Branch protection

`main` should require a pull request, the CI status check, and no force-push. The settings live in the GitHub repository, not in this file. See [docs/branch-protection.md](docs/branch-protection.md).
