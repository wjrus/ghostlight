# Custom EPIC aliases

Keep the aliases together in [`custom.epic`](custom.epic). Loading the file defines commands without sending anything to IRC.

| Command | Result |
| --- | --- |
| `/shrug i don't know` | Sends `¯\_(ツ)_/¯ i don't know` to the current joined channel. |
| `/shrug` | Sends just `¯\_(ツ)_/¯` to the current joined channel. |
| `/webinfo` | Shows the EPIC version and current nickname locally in the active chat. |

In a private conversation, the network console or a channel you have left, `/shrug` prints a local reminder. It never falls back to a previous channel.

## Update aliases without disconnecting

1. Edit `custom.epic` here and run `scripts/verify-engine` from the repository root. The tests check outgoing messages, live replacement and autoload on a synthetic IRC server.
2. Open **EPIC scripts** and compare any saved edits with your local copy. Choose **Import script**, select the tested file and review it. Enable **Autoload** to keep the aliases available on future connections to every network.
3. Select an online network and choose **Save & load**. For each additional online network, select it and choose **Load**. You can also type `/load custom.epic` on any connected network to reload the saved file. Use `/webinfo` to check the interpreter without posting to a channel.

Saving syncs the file. Loading runs it inside the existing EPIC process, keeping the IRC connection and joined channels intact. No browser refresh, client restart or application deployment is needed. Redefining an alias replaces it. If you remove one from the file, also run `/alias -name` in each live session to retire the old definition.
