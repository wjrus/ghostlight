// The site build turns each story into its own printable HTML document.
// All text here is plain text. The guide is the stable fragment in guides.html.
interface Story {
  id: string
  guide: string
  title: string
  intro: string
  example: [string, string][]
  questions: [string, string][]
}

export const sections: { name: string; stories: Story[] }[] = [
  {
    name: 'Join a community',
    stories: [
      {
        id: 'chat',
        guide: 'chat',
        title: 'A first visit to #stage',
        intro:
          'A friend sent you a chat link. You can join the conversation in a browser with just a nickname.',
        example: [
          ['Room', '#stage'],
          ['Nickname', 'Hazel'],
          ['First message', 'Hi! Is anyone going to the record fair?'],
        ],
        questions: [
          [
            'Who can hear me?',
            'A channel is a shared room. Everyone in #stage can read what you send there. Read the topic first. For a quieter conversation, select a nickname and start a direct message. Check the name above the message box before you send.',
          ],
          [
            'What does the server know?',
            'Your nickname is public. Joining shares your IP address with the IRC server. In a linked community, other server operators can see it too. Use a nickname you’re comfortable sharing. People can keep copies of messages.',
          ],
          [
            'What happens when I leave?',
            'Leave ends a guest session immediately. Close the last tab and you have 30 seconds to come back. If you want to keep your place, use Sign up inside chat while the session is still open.',
          ],
        ],
      },
      {
        id: 'account',
        guide: 'chat',
        title: 'Keep your place in chat',
        intro:
          'You’ve joined a few rooms as a guest. A community account can keep them open and collect replies while you’re away.',
        example: [
          ['Sign up', 'Keep this guest conversation'],
          ['Sign in', 'Return to a saved workspace'],
          ['Sign out', 'Leave IRC running on the host'],
        ],
        questions: [
          [
            'Which button keeps today’s conversation?',
            'Choose Sign up from inside the guest session. When registration is open, pick a public account name and a unique password of at least 12 characters. Save it somewhere safe. There’s no email reset. Signing in to an existing account discards the guest chat and drafts.',
          ],
          [
            'What follows me?',
            'Your account name becomes your first nickname. You can change the nickname with /nick and still sign in with the same account name. The host saves your recent chats, including direct messages, your settings and your latest IP address.',
          ],
          [
            'Do I need my own server?',
            'A member can use multiple devices and run EPIC5 scripts on this community’s network when the host supports them. Run your own Ghostlight to add other IRC networks. To go offline here, choose Disconnect & sign out. That signs out every device.',
          ],
        ],
      },
      {
        id: 'mobile',
        guide: 'mobile',
        title: 'From desktop to phone',
        intro:
          'You closed the laptop before someone answered. Open the same Ghostlight account on your phone to see what happened next.',
        example: [
          ['09:15 · Desk', 'You asked a question in #radio'],
          ['09:24 · IRC', 'Rowan mentioned your nickname'],
          ['09:40 · Phone', 'Catch up takes you to the reply'],
        ],
        questions: [
          [
            'Where do I sign in?',
            'Use the same community address and account on both devices. If you run Ghostlight, use the HTTPS address of your own installation. On a phone, localhost points to the phone itself. Leave the machine running Ghostlight awake and online.',
          ],
          [
            'Which messages need me?',
            'Open the menu and choose Catch up. Select a mention or direct message to read the surrounding lines. Open chat takes you there to reply. Done dismisses the alert across devices. The message stays in All unread until you read it.',
          ],
          [
            'Can the phone alert me when chat is closed?',
            'On a supported HTTPS installation, open Settings → Notifications and opt in to Background notifications on this device. Grant permission when asked. Some phones require a home screen app. Signing out on the phone stops push alerts there.',
          ],
        ],
      },
    ],
  },
  {
    name: 'Run your own client',
    stories: [
      {
        id: 'install',
        guide: 'install',
        title: 'Your own always-on client',
        intro:
          'Run Ghostlight on one computer and open it from several browsers. The computer running Docker holds the IRC connection.',
        example: [
          ['Already have a channel?', 'Join an IRC network'],
          ['Inviting a group?', 'Host a community'],
          ['Moving from another host?', 'Restore a backup first'],
        ],
        questions: [
          [
            'Where should it run?',
            'A laptop is fine for a first look. To stay online overnight, pick a computer that stays awake and connected. The standard Docker Compose setup starts four services for one owner. The browser, IRC connection, live EPIC5 interpreter and draft lab have separate jobs.',
          ],
          [
            'Who gets access?',
            'The default web address is http://localhost:8787 on that computer. Create the owner once from a private terminal, then sign in with the password you chose. Keep the port private. Use an SSH tunnel or set up HTTPS for another device.',
          ],
          [
            'Which first step should I choose?',
            'If you have a portable backup, restore it before adding networks. Otherwise you can join an existing network right away. Hosting visitors takes extra services and can wait until later. Keep the same Docker project name and volumes when updating.',
          ],
        ],
      },
      {
        id: 'join',
        guide: 'join',
        title: 'Find the right IRC room',
        intro:
          'Someone invited you to #radio. Two networks can have a room with that name, so ask for the network as well as the channel.',
        example: [
          ['IRC server · example', 'irc.example.org:6697'],
          ['Nickname', 'Hazel'],
          ['Autojoin channels', '#radio, #coffee'],
        ],
        questions: [
          [
            'Which address goes where?',
            'In your own Ghostlight, choose Join an IRC network or Add network. Replace the example with the server and TLS port the network publishes. Paste the hostname without a web address or path. Keep certificate verification on. The network name is your sidebar label.',
          ],
          [
            'Do I need another password?',
            'Your Ghostlight password opens your workspace. If the IRC network also requires an account, use its credentials under Identity, SASL & connection. Pick a free nickname and choose Connect.',
          ],
          [
            'How do I know I’m in?',
            'Look for the channel and its member list. Expand Joined #radio to see the details. If you skipped autojoin, type /join #radio or open Browse channels. Closing the tab keeps you connected. Typing /quit disconnects that network.',
          ],
        ],
      },
      {
        id: 'restore',
        guide: 'restore',
        title: 'Move to a new computer',
        intro:
          'You’re moving Ghostlight to a machine that can stay online. Keep the original installation until you have checked the new one.',
        example: [
          ['File', 'Your encrypted .ghostlight export'],
          ['Current account password', 'Owner password on the new machine'],
          ['Backup passphrase', 'The one you chose during export'],
        ],
        questions: [
          [
            'Which backup do I need?',
            'For a move, use Settings → System → Backup and restore on the old installation. Include message history if you need it. Keep the separate passphrase somewhere safe. For full disaster recovery you also need the server data and matching keys.',
          ],
          [
            'Why start with an empty workspace?',
            'Restore imports your profiles, settings and scripts into a fresh installation. Create the new owner first, then choose Restore a backup before adding any networks. Restore only a file you trust. Uploads, paste files, sensitive chat history, passkeys and sign-ins stay behind.',
          ],
          [
            'Why am I offline afterward?',
            'Automatic connections and script loading stay off so you can inspect the import. Review certificates and scripts, re-enter IRC credentials and disconnect the original client before reusing its nickname. Connect when ready and re-enable the autoload choices you want.',
          ],
        ],
      },
    ],
  },
  {
    name: 'Use your workspace',
    stories: [
      {
        id: 'media',
        guide: 'media',
        title: 'Share a photo or a long message',
        intro:
          'Send a picture of the record sleeve or a whole track list without filling the channel with dozens of lines.',
        example: [
          ['Photo', 'Attach up to four images, then Send'],
          ['Track list', 'Paste several lines → Review message → Create paste'],
          ['Take it down', 'Settings → Shared files → Expire link'],
        ],
        questions: [
          [
            'When does it leave my device?',
            'An attached image stays in the browser until you send. Create paste uploads the text immediately and puts a link in your draft for review. Removing the draft won’t delete the paste. Check for personal details and passwords before uploading.',
          ],
          [
            'Who can open it?',
            'Anyone with the link can read it, including a preview bot or someone who got a forwarded direct message. Choose a short lifetime for temporary material. Under Shared files, open Uploaded media or Shared pastes to expire a link early. People can keep copies.',
          ],
          [
            'Why is the paperclip missing?',
            'Sign in to an account on a host that allows uploads. Sensitive chats disable sharing. On your own installation, recipients need an address they can reach. A localhost link only works on the machine that hosts the file.',
          ],
        ],
      },
      {
        id: 'scripts',
        guide: 'scripts',
        title: 'Make a command of your own',
        intro:
          'An EPIC5 alias gives a name to something you type often. Try a greeting you can see without posting a message to a channel.',
        example: [
          ['Alias', 'alias webhello { echo Hello from $J! }'],
          ['Test input', '/webhello'],
          ['Local output', 'Hello from EPIC5-3.0.3!'],
        ],
        questions: [
          [
            'Can I try this without going live?',
            'Yes. Open EPIC5 scripts and choose Try an example. Test draft runs your code in a separate interpreter with a pretend channel called #lab. Compare the display with the outgoing lines. The example uses echo, so nobody else receives the greeting.',
          ],
          [
            'Why doesn’t saving change chat?',
            'Save keeps the file. Save & load runs it in your online interpreter. Autoload runs it again when EPIC5 starts. Your devices share the running alias. On a private installation, networks normally share it too.',
          ],
          [
            'What can a script do?',
            'Hooks can read messages and timers can send commands while you’re away. Only load code you trust. A hosted account is limited to the community network and its script libraries. Shell commands and new sockets are blocked. Hosting requires a working script sandbox for the editor to appear.',
          ],
        ],
      },
    ],
  },
  {
    name: 'Run a community',
    stories: [
      {
        id: 'host',
        guide: 'host',
        title: 'Open a room for your community',
        intro:
          'Give your group a place to meet in a browser. You can run the IRC server alongside your private client and keep your other networks separate.',
        example: [
          ['Visitor link', 'https://example.org/chat'],
          ['Welcome channel', '#stage by default'],
          ['Owner controls', 'Settings → Server hosting'],
        ],
        questions: [
          [
            'What does hosting add?',
            'The standard installation gives you a private client. Choose Host a community during setup to see how to add the managed Docker services. They provide a chat entrance, an IRC server and a separate workspace for each visitor. The project website stays on ghostlight.chat.',
          ],
          [
            'Who can join?',
            'Turn on Enable local IRC for guests and Allow public signups for accounts. Members get images, pastes, previews and background notifications by default, with limits. Adjust each under Member access. Direct IRC and server linking start off.',
          ],
          [
            'What should I try before inviting people?',
            'Set your greeting, welcome channel and message of the day in Server identity. Join as the operator, then open your public link in a private window as a guest. Look for both nicknames in the welcome channel.',
          ],
        ],
      },
      {
        id: 'moderation',
        guide: 'host',
        title: 'Look after a shared room',
        intro:
          'One person is disrupting chat. Decide whether the problem belongs to a channel, a saved account or everyone connecting from an address.',
        example: [
          ['Channel', 'Chat options → Manage channel'],
          ['Whole server', 'Settings → Public accounts'],
          ['Review a ban', 'Public accounts → Bans'],
        ],
        questions: [
          [
            'Can I deal with just this room?',
            'With channel privileges, use Manage channel to review modes and bans. A channel action affects that room. For server access, the managed owner can look up a guest or saved account under Public accounts. Check the account name as well as the current nickname.',
          ],
          [
            'What does a server kick do?',
            'Kick signs the person out on every device and disconnects them from your IRC server. They can return immediately. Ban account also blocks that account from signing in again. Other accounts and guest access remain available.',
          ],
          [
            'Why does the address warning matter?',
            'A guest address ban can disconnect everyone using the same public IP, including signed-in members on shared Wi-Fi. Check the scope before confirming the ban. Use Unban to lift the restriction. Other bans can still apply.',
          ],
        ],
      },
      {
        id: 'direct',
        guide: 'direct',
        title: 'Join from an IRC client',
        intro:
          'A friend prefers irssi or WeeChat. Direct TLS lets them join the same room as people using the browser.',
        example: [
          ['Server · example', 'irc.example.org'],
          ['Connection', 'TLS on port 6697, verify certificate'],
          ['Automatic join', 'Welcome channel · #stage by default'],
        ],
        questions: [
          [
            'What do I give my friend?',
            'Copy the exact hostname and port from Server hosting. Your friend chooses a free nickname, enables TLS verification and leaves the server password and SASL fields blank. A native connection is a guest session. It won’t open a saved browser workspace.',
          ],
          [
            'What does the host need?',
            'The optional TLS gateway needs a DNS name that reaches it directly, a matching certificate and a reachable IRC port. Keep the daemon’s own client port private. A web proxy alone won’t carry this traffic. Enable local IRC and Allow direct IRC over TLS in Settings.',
          ],
          [
            'What happens if I turn it off?',
            'The gateway closes the listener and disconnects direct guests. People in browser chat stay online. Direct access works independently of public signups and Friends, so you can welcome native clients without linking another server.',
          ],
        ],
      },
      {
        id: 'friends',
        guide: 'friends',
        title: 'Link two communities with Friends',
        intro:
          'Two groups want to share channels and nicknames while keeping accounts on their own hosts. Linking makes them one IRC network.',
        example: [
          ['First pair', 'The first owner approves the second'],
          ['Add a third', 'Both current servers must vote yes'],
          ['Add a fourth', 'Two of the three servers must vote yes'],
        ],
        questions: [
          [
            'What trust am I giving?',
            'Channels, direct messages and operator actions can cross servers. Other operators can see IP addresses and issue network bans. Passwords and saved workspaces stay on their home servers. Agree on moderation and tell users before linking.',
          ],
          [
            'Who decides?',
            'Each host needs managed UnrealIRCd and the Friends service. The joining owner sends a request to the coordinator by server name. Verify server details and the public key fingerprint over a separate trusted channel. Approval takes more than half of all existing servers, including offline servers in the count.',
          ],
          [
            'When are we connected?',
            'Membership changes restart Local IRC and disconnect local users. Once the servers reconnect, check Network servers for Linked and type /links. Traffic can travel through another member. Disabling linking pauses participation and preserves membership.',
          ],
        ],
      },
    ],
  },
]
