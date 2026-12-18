# Windows release 1.1.0

[Plan S5](../PLAN.md) · [Architecture](../ARCHITECTURE.md)

The Windows build creates an x64 per-user NSIS installer with a persistent Start menu shortcut and a separate portable executable. Both share the compiled app, project templates, Python wiki builder, icons and Getting started guide. The installer uses the same app ID as the running window.

The production build passed. The unpacked app archive contains the compiled output, package metadata and dependencies. Entry points, version and bundled resources were checked. No signing certificate is configured. Install, pin from Start, restart Windows and open the pin to complete manual verification. An existing portable pin must be replaced. A side-by-side portable settings file may need migration.

## Release artifacts

[OmniTool v1.1.0](https://github.com/Conflig/OmniTool/releases/tag/v1.1.0) includes a checksum file. Both executables reported 1.1.0 in their Windows version information.

| Windows x64 | Bytes | SHA-256 |
|---|---:|---|
| OmniTool-Setup-1.1.0.exe | 122350486 | e799f83afe583a1bab4f0f0c45f1f85841cc7d9f9e0bbc2d58e4725d18cdfa68 |
| OmniTool-Portable-1.1.0.exe | 111107674 | 089cc98d8243c39f989b231e103b821e43dfb74e2d6fc798f01e0b49d33abdd4 |

[OmniTool v1.1.2](https://github.com/Conflig/OmniTool/releases/tag/v1.1.2) adds Antigravity subagent filtering, docked Antigravity 2.x project switching, the opt-in Turbo permissions preset, and OmniTool's full project wiki.

| Windows x64 | Bytes | SHA-256 |
|---|---:|---|
| OmniTool-Setup-1.1.2.exe | 122360792 | 9fb5e305760ab65c2d7abf77c18b5dc713f1a5be6151324e4a6547da12d42fb8 |
| OmniTool-Portable-1.1.2.exe | 111114901 | 520d2280d9d87f5d19ecada55f63b44e9cf82eaf633c10446bc487b41ebc804c |
