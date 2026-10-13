## Summary

<!-- What changes and why. The title is a Conventional Commit: fix: …, feat: …, docs: … -->

## User-facing changes

<!-- Tool names, titles, descriptions, input schemas or annotations; environment variables; the
log-line format; outputs clients parse. Write "None" if there are none. -->

## Checklist

- [ ] `npm run check` passes.
- [ ] `npm run test:integration` passes, if the write path, `/comms`, the restart scope or the HTTP
      surface changed.
- [ ] Documents named in the triggers (CONTRIBUTING.md § Documentation) are updated, and every
      touched statement is still true of the code.
- [ ] The diff and the commit messages contain no environment details (hosts, domains, IPs, paths,
      flow content from a real instance).
