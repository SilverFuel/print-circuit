# Maintaining Print Circuit

- Keep the dashboard listen-only. Do not send printer commands or request status dumps.
- Keep Studio files, access codes, serial numbers, printer addresses, private settings, logs, local artwork and compiled launchers out of Git.
- Work from sample data. Tests must never rely on a real printer or user account.
- Keep the Windows download usable without a package install. Update the setup guide when startup changes.
- Check Git status and read the relevant files before editing. Keep unrelated changes intact.
- Run `node --test test/*.test.mjs` and `node launcher/build.mjs`. Run `python -B test/layout.py` and `python -B test/motion.py` for browser changes.
- Review staged files for private data. When the user requests publication, push only the reviewed change and verify the remote revision and checks. Never auto-upload a working folder.
