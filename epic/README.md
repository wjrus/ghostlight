# EPIC scripts

[`webinfo.epic`](webinfo.epic) adds `/webinfo`. It prints the interpreter version and current nickname in the active chat, for example `EPIC5-3.0.3 as alice`. The output stays in EPIC Web and can appear in your scrollback.

## Test and load a change

1. Run `scripts/verify-engine` from the repository root. The [native test](../engine/verify.mjs) loads the actual file against loopback IRC, checks a nick change and a reload, and checks that no commands reach IRC from the script.
2. In **EPIC scripts**, compare any existing copy with your edits before replacing it. Choose **Import script**, select the tested file, and review the text. Leave **Autoload** off for a one-session trial.
3. Select an online network and choose **Save & load**. Select each additional online network and choose **Load**. Run `/webinfo` in each network console to verify the result.

The library keeps the saved file across reconnects. Use `/load webinfo.epic` to restore the alias in a fresh session. To remove it from the current interpreter, run `/alias -webinfo`. No application deployment or IRC reconnect is needed.
