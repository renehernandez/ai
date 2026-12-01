# Pi model family routing

## Outcome

Assign each managed Pi role a shared, unversioned model family and resolve it
through the selected profile to a concrete provider and model. Updating a
family mapping upgrades every role using that family in that profile.

## Design

AX owns resolution during sync. Reuse the existing concrete route table as the
installed contract for templates, launch enforcement, side sessions, and workflow
snapshots. Reject missing families and invalid routes before installation.
Personal resolves Claude families through the existing bridge. Work resolves
them through the configured fs-gateway Bedrock provider. OpenAI families retain
their existing provider. Preserve role labels and thinking levels.

Work bootstrap skips Claude Code and bridge pre-download; personal retains both.
Credentials remain workstation-owned. Existing workflow snapshots retain their
concrete routes and fail closed when they no longer match installed routes.

## Proof

Validate profile resolution, missing mappings, managed launch identity and
profile-specific bootstrap behavior. Exercise isolated AX sync for both
profiles, then verify a gateway model request on the work machine. Preserve
native hooks and publish one draft change request under the selected work
profile.

The change exceeds the 15-file target because the configuration cutover must
update both AX consumers and their fixtures together. Splitting those changes
would leave either templates or installed routes reading the wrong source format.
