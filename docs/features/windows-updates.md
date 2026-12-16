# Windows updates

[Plan U1](../PLAN.md) · [Architecture](../ARCHITECTURE.md)

OmniTool opens after a normal installation. The installed build checks the latest stable private GitHub release at startup and when requested. The version button opens release notes. The user must confirm before download. Portable and development builds link to the release page for manual downloads.

The main process discovers GitHub CLI and uses its existing sign-in. Only the main window can request these operations. The renderer cannot supply a repository, path or executable. Main rechecks the approved version and digest, downloads the exact setup asset into a fresh temporary directory and checks its byte length and SHA-256 against GitHub metadata. It starts the installer separately, then quits through the normal docking cleanup. The installer launches OmniTool after setup.

Typechecking, production build and isolated update tests passed. A live read of the private release downloaded and verified the 1.1.0 installer without starting it. Tests covered semantic versions, drafts, prereleases, missing assets and altered files. The app archive and guide were checked. End-to-end upgrade from the in-app button still needs a newer release.

The installer is unsigned. The checksum verifies download integrity against GitHub metadata and relies on repository access controls. Installers remain in Windows temporary storage. If setup is interrupted, run the published installer manually. No release EXEs belong in the tracked wiki asset folders.
