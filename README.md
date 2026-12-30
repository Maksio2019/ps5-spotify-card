<div align="center">

<p><img src="images/banner.webp" alt="PS5 Spotify card: Spotify in the PS5's own music card, no PSN needed" width="100%"></p>

[![Release](https://img.shields.io/github/v/release/Maksio2019/ps5-spotify-card?style=for-the-badge&label=Release&labelColor=14171c&color=1db954)](https://github.com/Maksio2019/ps5-spotify-card/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Maksio2019/ps5-spotify-card/spotify-card.elf?style=for-the-badge&displayAssetName=false&label=Downloads&labelColor=14171c&color=2b49d8)](https://github.com/Maksio2019/ps5-spotify-card/releases)
[![Tested on firmware 9.20, 9.60, 13.60 and 14.42](https://img.shields.io/badge/Tested%20on-9.20%20%7C%209.60%20%7C%2013.60%20%7C%2014.42-2b49d8?style=for-the-badge&labelColor=14171c)](#compatibility)
[![MIT license](https://img.shields.io/github/license/Maksio2019/ps5-spotify-card?style=for-the-badge&label=License&labelColor=14171c&color=4b5563)](LICENSE)
[![Join the Discord server](https://img.shields.io/badge/Discord-Join-5865f2?style=for-the-badge&labelColor=14171c&logo=discord&logoColor=white)](https://discord.gg/ncT6WzknNb)
[![Open an issue](https://img.shields.io/badge/Issue-Open-1db954?style=for-the-badge&labelColor=14171c&logo=github&logoColor=white)](https://github.com/Maksio2019/ps5-spotify-card/issues)

[**Install**](#install) · [**Features**](#features) · [**Compatibility**](#compatibility) · [**Troubleshooting**](#when-something-goes-wrong) · [**Changelog**](#changelog) · [**Build**](#build)

</div>

Brings Spotify back to the PS5's own music card (Control Center > Music) on jailbroken consoles that are not signed in to PSN. The card itself is Sony's; nothing is redrawn.

- **One ELF.** You only need the Spotify app **installed**. You never have to open it or sign in to it on the PS5.
- **Sign in once**, by picking the PS5 in the Spotify app on your phone. After a reboot, just load the ELF again.
- **Spotify Free works too**, you do not need Premium.

Questions, or an idea for something to add? [Join the Discord](https://discord.gg/ncT6WzknNb) or [open an issue](https://github.com/Maksio2019/ps5-spotify-card/issues).

<img src="images/line.svg" alt="" width="100%">

## Screenshots

<table>
<tr>
<td width="50%"><img src="images/playlists.webp" alt="A playlist in the music card with Shuffle play as its first row"></td>
<td width="50%"><img src="images/smart-shuffle.webp" alt="The player with a song mixed in by smart shuffle, and the X and + buttons"></td>
</tr>
<tr>
<td colspan="2"><img src="images/lyrics.webp" alt="The player with the lyrics of the song beside it"></td>
</tr>
</table>

<img src="images/line.svg" alt="" width="100%">

## Features

| Feature | What you get |
| --- | --- |
| **Your library** | All your playlists, Liked Songs, recommendations and podcasts, which show how far you have listened |
| **Search** | Songs, artists, albums, playlists and podcasts, with the PS5 keyboard |
| **Shuffle** | "Shuffle play" on every playlist and artist, "Shuffle album" on every album with more than one song |
| **Smart shuffle** | In the `...` menu of the player, also in the small one. Playlists only. Mixed-in songs are marked green; in a playlist of your own, **+** adds one and **X** hides it |
| **Lyrics** | Beside the player, in time with the song. Pick a line and the song goes on from there. The microphone button turns them on and off |
| **Next up** | The next songs in their real order, about 80 of them, including what you queued on your phone or PC. Press one to jump to it |
| **Queue** | Press the Options button on a song while something plays: Play next, Add to queue. In "Next up" also Move and Remove from queue, and Clear queue on songs you queued |
| **Playlist control** | Add songs and whole albums to your own playlists, or remove songs from them. Off at first, turn it on in Settings |
| **Spotify's DJ** | If your account has it: open DJ and press "Start DJ". Queueing songs does not work while it plays |
| **PlayStation playlists** | "Featured on PlayStation" and "Gaming music" |
| **Settings** | The last row on the left, with switches for messages, search results, playlist control, PlayStation playlists, podcasts and lyrics |

<img src="images/line.svg" alt="" width="100%">

## Compatibility

| Status | Firmware |
| --- | --- |
| **Confirmed** | 9.20, 9.60, 13.60, 14.42 |
| **Should work** | Everything else from 9.20 to 14.42 |
| **Not tried yet** | Below 9.20 |

**Spotify app:** the card works with every version from 01.007.000, the oldest one publicly available, up to the latest, 01.021.000. If you install it fresh, take the latest one that works on your firmware. Older versions work just as well with the card, so there is no need to update. 01.007.000 itself needs firmware 7.40 or newer. Below that there is only the PS4 version (CUSA01780), which nobody has tried with the card yet.

If it doesn't work on yours, [open an issue](https://github.com/Maksio2019/ps5-spotify-card/issues). If you try one that isn't confirmed, tell me how it went on [Discord](https://discord.gg/ncT6WzknNb) or in an [issue](https://github.com/Maksio2019/ps5-spotify-card/issues).

- **Spotify Free** works: signing in, picking songs and skipping. Spotify still plays its ads, and the card keeps working normally with them. Nobody has checked yet what happens when you run out of skips.
- **np-fake-signin** is not needed since v0.1.1.
- **[Spotless](https://github.com/Maksio2019/spotless)** is only needed if you also want to use the Spotify app itself ("Listen on Spotify").

<img src="images/line.svg" alt="" width="100%">

## Before you use it

> [!WARNING]
> **It can freeze the menus.** Do not load it while a game with unsaved progress is running. An earlier build caused a black screen that needed a reboot. That part was rewritten and the black screen has not come back, but the cause was never proven. Sometimes the menus also restart a second time while the card loads; it still works afterwards.

> [!CAUTION]
> **It stores a Spotify login on the PS5**, in `/data/spotify-card/login.json`. This is not your password, but it can be used to sign in to your account. FTP servers for jailbroken consoles usually have no password, so anyone on your network can copy the file while one is running. The names of your playlists are kept next to it in `shelves.json`.

- **It can stop working.** A different PS5 firmware can change Sony's music card, and Spotify can change its servers at any time. Either one may need a new version of the card.

<img src="images/line.svg" alt="" width="100%">

## Install

You need a PS5 with a working jailbreak, an ELF loader and a package installer. It has to be online.

### 1. Get the Spotify app

This project does not include or download Spotify. **Skip this step if a version that runs on your firmware is already installed.**

| Your firmware | Spotify version | Where to get it |
| --- | --- | --- |
| **10.20 and up** | The latest one that works on your firmware, for example 01.020.000 on 13.60 | [PROSPEROPatches](https://prosperopatches.com/PPSA05688) lists all versions |
| **7.40 up to 10.20** | 01.007.000 | [Dr.Yenyen's post on X](https://x.com/calmboy2019/status/2111920392977727790). Take the file that starts with `PPSA05688-1.007.000`, it is already merged |
| **Below 7.40** | The PS4 version (CUSA01780) | Same post on X: install the base and one update, `readme.txt` in the zip says which. Nobody has tried the card with it yet |

<details>
<summary><b>How to download and merge the package from PROSPEROPatches</b></summary>

<br>

1. Open the version for your firmware on [PROSPEROPatches](https://prosperopatches.com/PPSA05688) and download three files: **SC**, **CRC** and **Download Piece PKG** under "Piece 0". You do not need **DP**. Put them in one new folder, keep the original filenames and do not mix versions:

   ```text
   EP4950-PPSA05688_00-SPOTIFYMUSIC0000.pkg      (Piece 0)
   EP4950-PPSA05688_00-SPOTIFYMUSIC0000_sc.pkg   (SC)
   EP4950-PPSA05688_00-SPOTIFYMUSIC0000.crc      (CRC)
   ```

2. The download comes in pieces that have to be merged into one package. [Download the merge tool](https://github.com/Maksio2019/ps5-spotify-card/releases/download/v0.6.3/merge_spotify.py) and put it into the same folder. It should look like this:

   ```text
   spotify/
   ├── EP4950-PPSA05688_00-SPOTIFYMUSIC0000.pkg
   ├── EP4950-PPSA05688_00-SPOTIFYMUSIC0000_sc.pkg
   ├── EP4950-PPSA05688_00-SPOTIFYMUSIC0000.crc
   └── merge_spotify.py
   ```

   Then open a terminal in that folder and run the tool. It needs Python 3:

   ```sh
   python3 merge_spotify.py
   ```

   On Windows, a double click works too. It checks the files, tells you which firmware that version needs and creates `Spotify-<version>.pkg` in the folder. If something is missing or damaged, it says which file.
3. Install the merged package on your PS5 with your usual package installer.

</details>

### 2. Load the card

1. Download [`spotify-card.elf`](https://github.com/Maksio2019/ps5-spotify-card/releases/latest/download/spotify-card.elf) from the latest release.
2. Send it to your ELF loader (port 9021) after your other payloads. The menus reload once, then a notification says "Spotify card: ready".

### 3. Sign in with your phone

> [!IMPORTANT]
> Until you do this, the card only says "Can't load". You only do it once.

1. Open Control Center > Music on the PS5. "Can't load" is normal here. After a few seconds a notification tells you to pick the PS5 on your phone.
2. Open Spotify on your phone, on the same network, play a song and pick the PS5.
3. On the PS5, open Control Center > Music > Spotify again and wait for your playlists. The very first time this takes a few seconds.

**After a reboot**, load the ELF again. You do not need the phone, the card signs in by itself. Your playlists are there at once, but playing a song can still take a few seconds, because Spotify's player has to sign in first.

**To switch accounts**, pick the PS5 on the other person's phone and open Music again.

**To update**, load the new ELF. It replaces the one that is running, and the menus reload once. Wait until your playlists open before you load another one.

**To remove it**, delete the folder `/data/spotify-card` and reboot without loading the ELF. To make the stored login useless, use "Sign out everywhere" on your Spotify account page.

<img src="images/line.svg" alt="" width="100%">

## When something goes wrong

<details>
<summary><b>"Can't load" the first time</b></summary>

<br>

This is normal until you have signed in. Pick the PS5 in the Spotify app on your phone, then open the card again.

</details>

<details>
<summary><b>"Can't load" later on</b></summary>

<br>

Check that the PS5 is online, including any DNS payload you use. Then close the card, wait a minute and open it again. If it stays, pick the PS5 on your phone once more.

</details>

<details>
<summary><b>"You're not signed in"</b></summary>

<br>

This is Sony's PSN message. v0.1.0 shows it unless np-fake-signin is running or a USB drive is connected. Update to v0.1.1 or newer.

</details>

<details>
<summary><b>The menus are stuck</b></summary>

<br>

Hold the power button until the second beep. Do not load the ELF again before you have reported the problem.

</details>

**Need help?** Ask on [Discord](https://discord.gg/ncT6WzknNb) or [open an issue](https://github.com/Maksio2019/ps5-spotify-card/issues). For bugs, issues are preferred, but you can also post them in `#bug-reports` on Discord.

**Reporting a problem:** [open an issue](https://github.com/Maksio2019/ps5-spotify-card/issues), attach `/data/spotify-card/log.txt` and `card.txt`, and name your firmware and Spotify version. If you have loaded the ELF again since the problem, attach `log.old.txt` and `card.old.txt` instead; they are from the load before. `card.txt` and `card.old.txt` can contain the IDs of playlists you opened.

**Never share `login.json` or `shelves.json`.**

<img src="images/line.svg" alt="" width="100%">

## Changelog

### v0.7.0

- **Lyrics:** a microphone button next to `...` in the player shows them beside the card, in time with the song. They stay on for the next songs. Songs without lyrics on Spotify don't have the button. Some only have lyrics without times: those scroll evenly over the whole song. You can't pick a line there, but up and down move the text.
- **Pick a line:** press right on the microphone button to go into the lyrics, then up and down. X plays the song from that line, Circle closes the lyrics.
- **Always show lyrics:** a new switch in Settings, off at first. With it, the player opens with the lyrics on.
- **Fast skipping with L2 and R2:** every press counts now. Before, the PS5 dropped some of them, and the time could end up ahead of the song.
- **R2 on some songs started from search** jumped back to 0:00. Fixed.

<details>
<summary><b>Older versions</b></summary>

### v0.6.4

- **Dead buttons fixed:** when the menus restarted in the middle of a song, play, pause and skip did nothing until the next song. Now they keep working.
- **Song title and small player** are back right after such a restart too, also when you load the card while music plays.

### v0.6.3

- **Firmware 14.40 and 14.42:** the card starts there now. Before, it stopped right away without a message.
- **Smart shuffle on firmware 9.xx:** the green mark should now also show in the player, in front of the title of a song that smart shuffle mixed in.

### v0.6.2

- **Own port:** the card no longer blocks the port of [WelcomeHub](https://github.com/geodox/ps5-wh-widgets). Its widgets don't load together with the card yet.
- **All artists of a song** show up right away, instead of the first one now and the rest a moment later.
- **Opening the player from the small player** no longer shows the playlist on the right for a moment, and Circle brings back what was open before.

### v0.6.1

- **Switching accounts:** when someone else picks the PS5 on their phone, the card shows their playlists the next time you open Music. Before, it kept the old account's playlists for up to an hour.

### v0.6.0

- **Firmware 9.xx:** the card should now load there too. Tested by one person on 9.20.
- **Playlist control:** a switch in Settings, off at first. With it, the Options menu can add songs and whole albums to your own playlists, and remove songs from them. Adding a song to the playlist that plays, new in v0.5.0, is part of this switch now.
- **Shorter Options menus:** entries that would do nothing are gone.

### v0.5.0

- **Settings:** the last row on the left. There you can turn on messages for added songs, keep search results for 10 minutes after closing Music, and hide the PlayStation playlists or podcasts.
- **More in the Options menu:** "Play next" puts a song before the ones you queued earlier, "Clear queue" empties the queue, and a song can be added to your own playlist while that playlist plays.
- **PlayStation playlists:** "Featured on PlayStation" and "Gaming music" are back.
- **More to pick from:** all your playlists instead of the first 50, longer rows, and an artist's albums in the search results.
- **Smart shuffle in the small player:** you can turn it on there too, and mixed-in songs are marked.
- **Podcasts** show how far you have listened, with date and length.

### v0.4.0

- **Smart shuffle:** open the `...` menu in the player and pick "Smart shuffle" under Shuffle. Spotify mixes songs that fit into your playlist and marks them green. It remembers the setting for each playlist. Albums and artists do not have it.
- **Add or hide a mixed-in song:** while one plays in a playlist of your own, there are two buttons left of the volume. **+** adds it to the playlist, pressing it again takes it out. **X** hides it from smart shuffle and skips to the next song.
- **Shuffle an album:** the first row of every album with more than one song is "Shuffle album". Pressing a song in an album plays the album in order from there.
- **Ready before you open it:** once you have signed in, the card loads right after the ELF. Spotify's player starts with it, so the PS5 shows up in the device list on your phone.

### v0.3.0

- **Search Spotify:** the first row on the left opens the PS5 keyboard. The results are songs, artists, albums, playlists and podcasts, and the last search stays in the list.
- **Change what comes next:** press the Options button on a song in "Next up" to move it or remove it from the queue. While moving, up and down carry the song, X places it and Circle cancels.
- **See the whole queue:** "Next up" shows as many songs as Spotify's server knows, about 80 instead of 15, including songs you queued on your phone or PC.

### v0.2.0

- **Shuffle a playlist:** the first row of every playlist and of Liked Songs is "Shuffle play". It starts at a random song and turns shuffle on.
- **Queue a song:** highlight a song or podcast episode, press the Options button and pick "Add to queue". Something has to be playing already, and it does not work while Spotify's DJ plays.
- **See what comes next:** the list below the player shows the next songs in their real order, queued songs first. Press one to jump straight to it.
- **Start Spotify's DJ**, if your account has it: open DJ and press "Start DJ".

</details>

<img src="images/line.svg" alt="" width="100%">

## How it works

The card asks Sony's servers whether Spotify is linked and what to show. Without PSN those requests fail. The payload places a script in the card that answers only those requests, using content fetched from Spotify for your own account. Sony's music page also refuses to open without PSN, so the script tells that page and the small player that PSN is signed in; the other menus keep the real state. Songs are played by Spotify's own background player on the PS5.

| File | What it does |
| --- | --- |
| `js/spcard.js` | The script |
| `payload/main.c`, `payload/remote.h` | Place it in SceShellUI and put it back when the menus restart |
| `payload/server.c` | A small server on 127.0.0.1 that stores the login for the script. Every request needs a key made at each start |

Your Spotify token is only sent to Spotify. The placeholder PSN token never leaves the console.

<img src="images/line.svg" alt="" width="100%">

## Build

Needs Linux or WSL, [ps5-payload-sdk](https://github.com/ps5-payload-dev/sdk), LLVM and Python 3:

```sh
bash payload/build.sh            # writes out/spotify-card.elf
python3 test/server_test.py      # needs clang-18
```

For firmware 14.40 and 14.42 the SDK has to be newer than its release v0.50: build it from its `master` branch.

<img src="images/line.svg" alt="" width="100%">

## Credits

Attaching to SceShellUI and finding the hook are adapted from [ps5-discord-ng](https://github.com/geodox/ps5-discord-ng) (MIT, see `payload/LICENSE.ps5-discord-ng`). `payload/shellui_coord.h` is MIT licensed and comes from the same project.

Not affiliated with Sony or Spotify. No files from either are included.

## License

[MIT](LICENSE)
