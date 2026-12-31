# Security

Flamekeys runs entirely in the browser. It has no server and no accounts, and it makes no network requests. What it does take in is files: `.chaos` flames, `.flamekeys` projects, transform libraries, MIDI and audio.

If you find a file that makes Flamekeys run code, send data anywhere, or lock up, please report it privately: open the **Security** tab of this repository and choose **Report a vulnerability**. Attach the smallest file that shows it. Please do not open a public issue for it.

You get an answer within two weeks. When the problem is confirmed it is fixed first and then published as an advisory, with credit to you if you want it.

Only the latest release and `main` get fixes.

## Checking a download

Every release carries `SHA256SUMS.txt` and a signed record of the workflow that built it. With the [GitHub command line](https://cli.github.com/):

```
gh attestation verify flamekeys-1.0.0.html --repo Zetyre/flamekeys
```
