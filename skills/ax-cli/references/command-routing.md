# AX Command Routing

| Need | AI repository | Managed shim |
| --- | --- | --- |
| Initialize/switch profile | `vp run ax sync --profile <name>` | `ax sync --profile <name>` |
| All runtime surfaces | `vp run ax sync` | `ax sync` |
| Skills | `vp run ax skills sync` | `ax skills sync` |
| Instructions/rules | `vp run ax instructions sync` | `ax instructions sync` |
| Hooks | `vp run ax hooks sync` | `ax hooks sync` |
| Managed configs | `vp run ax configs sync` | `ax configs sync` |
| Repo-local OpenSpec | `vp run ax openspec sync` | `ax openspec sync` |
| Read-only state | `vp run ax status` / `validate` | `ax status` / `validate` |

Run the matching scoped `status` or `validate` where available. Top-level sync
validates the full candidate before success.

## Managed configs

Use `configs status`, `configs sync`, and `configs validate`. Ownership is the
exact TOML leaves or JSON `managedPaths` declared under `runtime.configs` plus
the selected profile's `profiles.<name>.configs`; a profile that omits a tool,
such as `work` for Pi, leaves that file to the machine. Profile configs need a
selected profile, so an uninitialized `configs` command stops like status.
JSON arrays and objects at a managed path are owned as a whole; other values
are preserved. Validation includes the mise validator for TOML and JSON
structure for Pi/herdr-core. It does not prove provider authentication or inference.
Never hand-edit a managed value. Use top-level sync when model configuration
and runtime adapters change together so they share one transaction.

## OpenSpec

Run `openspec status` first. Missing/context-required state needs
`--context-file <path>` in headless use. Configured state may use
`--review-config` plus `--accept-config-changes` only with authorization. Finish
with `openspec validate`; AX resolves the upstream executable from PATH.

## Isolated proof

```bash
HOME=<isolated-home> vp run ax --runtime-root <isolated-runtime-root> status
HOME=<isolated-home> vp run ax --runtime-root <isolated-runtime-root> sync
HOME=<isolated-home> vp run ax --runtime-root <isolated-runtime-root> validate
```

If synchronization is interrupted, rerun the same sync; the transaction engine
owns restoration and disposable source cache handling.
