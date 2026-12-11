# Repository workflow

- `main` is the default, release-ready branch. Do not make project changes directly on `main`; create a short-lived `feat/*`, `fix/*`, or `chore/*` branch from `main` and open a pull request.
- Keep pull requests focused. The macOS build check must pass before merging into `main`.
- Do not create a long-lived `develop` branch for this project.
- For a release, bump `version` in `package.json` in a pull request to `main`. After merging and pushing, run `pnpm run release` from a clean local `main` that matches `origin/main`.
- Publish stable releases only from `main`. Keep each `v<version>` tag attached to the exact commit used to build its artifacts. Do not move or reuse a published version tag; increase the package version for a new release.
- A release requires GitHub CLI authentication and the existing `PageDock Code Signing` identity in the login keychain. Upload the generated zip, blockmap, and `latest-mac.yml` together.
- Before handing off code changes, inspect the diff and run relevant local checks when available. GitHub Actions runs the project build for pull requests and pushes to `main`.
