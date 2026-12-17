# Research winner archive

ARC-01/02, REV-07 and PRV-05/06. The archive supports individually consented research winner listings. The existing CMS and photo library handle their own approved records and consent. The research archive does not import an abstract, an author roster, scientific material, supervisor details, or certificate records.

## Review and consent

1. A Scientific Administrator or Super Admin opens **Research archive approvals** from the research judging workspace. Only an already published research award on the accepted version can be proposed. The proposal captures the exact display name and award label.
2. The participant sees those two fields under **My MSRC → Research → Public archive consent**. They can check the consent statement and grant permission for that specific record, or leave the request unanswered. They can withdraw current consent in the same section.
3. Staff publish the record for the current consent version in a separate action. The locale-specific public page at `/en/archive/2027` or `/ar/archive/2027` displays only the two approved fields. It reads without shared application cache, so withdrawing consent excludes the record from subsequent public requests. A new grant needs another staff publication. The archive action never sends an email.

## Availability and retention

The runtime gate is `RESEARCH_ARCHIVE_ENABLED` and defaults closed. The archive migration seeds no edition policy. An approved edition requires configured `enabled` and `public_enabled` database gates to publish and serve winners. Staff can rehearse draft requests and consent before enabling the public database gate. Disabling the public database gate does not disable withdrawal from the private owner page. Staff and participant session rules remain in force for private archive access, while the public reader is independent of accepting new accounts or operating assignment queues.

The archive stores the reviewed public snapshot, record-specific consent versions, and bound publication history separately from operational research documents. Archive tables have forced RLS and no direct client grants. Their internal identity links do not create foreign keys to source research and account tables. The scope never transfers consent to another edition.

Organizer approval is required for the published archive wording, release timing, record retention and the contact process for withdrawal after private account access closes. These settings and approvals were not applied to hosted systems. Local synthetic database assertions cover unauthorized actors, closed gates, stale approval, the public field boundary, withdrawal and fresh consent.
