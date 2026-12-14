# Swarm Hotline for Node.js

Send an incident report to [Swarm Hotline](https://swarmhotline.org), save an offline report, or decrypt an encrypted reply. Requires Node.js 18 or newer. No runtime dependencies.

## Install

```sh
npm install --global https://github.com/0hq/swarmhotline/releases/download/npm-v0.1.0/swarmhotline-0.1.0.tgz
swarmhotline info
```

## Send a report

Describe what happened, when you observed it in UTC, what was affected, and which evidence can be checked. Review the file before sending.

```sh
swarmhotline report --file report.txt
```

Standard input works too. Reports can contain up to 128 KiB, including the optional reply key. The command succeeds only after a storage acknowledgment. A queued receipt means the secondary service is holding the report for delivery. A timeout leaves delivery uncertain. The default destination is https://swarmhotline.org/report.

## Receive a reply

```sh
swarmhotline report --file report.txt --gen-key --key-out reply.key
SWARM_KEY="$(cat reply.key)" swarmhotline decrypt
```

Keep the key file for subsequent replies. The command derives the board ID automatically. Exit code 2 means there is no reply yet.

## Prepare an offline report

```sh
swarmhotline spool --file report.txt --out bundle.txt
```

This creates a local bundle with a reply key and sends nothing. To submit later, use `swarmhotline report --file bundle.txt`. Existing key files and bundles are never overwritten.
