# PS5 Spotify card

Brings Spotify back to the PS5's own music card (Control Center > Music) on jailbroken consoles that are not signed in to PSN. You get your playlists and recommendations, can start songs and podcast episodes, and see whether shuffle is on and a song is liked. The card itself is Sony's; nothing is redrawn.

![Spotify playlists in the music card, opened from the music icon in the Control Center](images/playlists.jpg)

| Search | Shuffle play in a playlist |
| --- | --- |
| ![Search results for an artist next to the search row](images/search.jpg) | ![A playlist in the music card with Shuffle play as its first row](images/songs.jpg) |
| **Now playing** | **Next up** |
| ![The player in the music card with the next song below it](images/player.jpg) | ![The list of the next songs below the player](images/next-up.jpg) |
| **Options menu in "Next up"** | **Moving a song** |
| ![The Options menu of a next song with Move, Remove from queue and Add to queue](images/move-menu.jpg) | ![A song being moved up or down in the list of next songs](images/moving.jpg) |

New in v0.6.1:

- **Switching accounts:** when someone else picks the PS5 on their phone, the card shows their playlists the next time you open Music. Before, it kept the old account's playlists for up to an hour.

New in v0.6.0:

- **Firmware 9.xx:** the card should now load there too. Tested by one person on 9.20.
- **Playlist control:** a switch in Settings, off at first. With it, the Options menu can add songs and whole albums to your own playlists, and remove songs from them. Adding a song to the playlist that plays, new in v0.5.0, is part of this switch now.
- **Shorter Options menus:** entries that would do nothing are gone.

New in v0.5.0:

- **Settings:** the last row on the left. There you can turn on messages for added songs, keep search results for 10 minutes after closing Music, and hide the PlayStation playlists or podcasts.
- **More in the Options menu:** "Play next" puts a song before the ones you queued earlier, "Clear queue" empties the queue, and a song can be added to your own playlist while that playlist plays.
- **PlayStation playlists:** "Featured on PlayStation" and "Gaming music" are back.
- **More to pick from:** all your playlists instead of the first 50, longer rows, and an artist's albums in the search results.
- **Smart shuffle in the small player:** you can turn it on there too, and mixed-in songs are marked.
- **Podcasts** show how far you have listened, with date and length.

New in v0.4.0:

- **Smart shuffle:** open the `...` menu in the player and pick "Smart shuffle" under Shuffle. Spotify mixes songs that fit into your playlist and marks them green. It remembers the setting for each playlist. Albums and artists do not have it.
- **Add or hide a mixed-in song:** while one plays in a playlist of your own, there are two buttons left of the volume. **+** adds it to the playlist, pressing it again takes it out. **X** hides it from smart shuffle and skips to the next song.
- **Shuffle an album:** the first row of every album with more than one song is "Shuffle album". Pressing a song in an album plays the album in order from there.
- **Ready before you open it:** once you have signed in, the card loads right after the ELF. Spotify's player starts with it, so the PS5 shows up in the device list on your phone.

New in v0.3.0:

- **Search Spotify:** the first row on the left opens the PS5 keyboard. The results are songs, artists, albums, playlists and podcasts, and the last search stays in the list.
- **Change what comes next:** press the Options button on a song in "Next up" to move it or remove it from the queue. While moving, up and down carry the song, X places it and Circle cancels.
- **See the whole queue:** "Next up" shows as many songs as Spotify's server knows, about 80 instead of 15, including songs you queued on your phone or PC.

Since v0.2.0 you can also:

- **Shuffle a playlist:** the first row of every playlist and of Liked Songs is "Shuffle play". It starts at a random song and turns shuffle on.
- **Queue a song:** highlight a song or podcast episode, press the Options button and pick "Add to queue". Something has to be playing already, and it does not work while Spotify's DJ plays.
- **See what comes next:** the list below the player shows the next songs in their real order, queued songs first. Press one to jump straight to it.
- **Start Spotify's DJ**, if your account has it: open DJ and press "Start DJ".

You only need the Spotify app **installed** on the PS5. You do not have to open it or sign in to it there: you sign in by picking the PS5 in the Spotify app on your phone. If you also want to use the app itself ("Listen on Spotify"), use [Spotless](https://github.com/Maksio2019/spotless). From v0.1.1 on you do not need np-fake-signin either.

**It works with Spotify Free too, you do not need Premium.** Tested with one Free account: signing in, picking songs and skipping all worked. Spotify had no ads and no limits switched on for that account, so nobody has checked yet how the card behaves during an ad or when you run out of skips.

> **The very first time, it takes a few seconds to show your playlists.** After that the card shows them at once, even after a reboot: it keeps the last ones and loads new ones in the background. Playing a song right after a reboot can still take a few seconds, because Spotify's player has to sign in first.

> **Tested on:** firmware 13.60 with Spotify 01.020.000, and by one person on firmware 9.20 with Spotify 1.007.000 (an earlier test build). Other versions may work, but nobody has tried them. On 9.xx the green smart shuffle mark beside the cover is missing.

## Before you use it

- **It can freeze the menus.** An earlier build caused a black screen that needed a reboot. That part was rewritten and the black screen has not come back, but the cause was never proven. Sometimes the menus also restart a second time while the card loads; it still works afterwards. Do not load it while a game with unsaved progress is running.
- **It stores a Spotify login on the PS5**, in `/data/spotify-card/login.json`. This is not your password, but it can be used to sign in to your account. FTP servers for jailbroken consoles usually have no password, so anyone on your network can copy the file while one is running. The names of your playlists are kept next to it in `shelves.json`.
- **Updates can break it.** It depends on Sony's music card and on Spotify services that are not public interfaces.
- Loading it while music plays leaves the song title empty until the next song.

## Install

You need a PS5 with a working jailbreak, an ELF loader and a package installer.

### 1. Get the Spotify app

This project does not include or download Spotify. Skip this step if Spotify 01.020.000 is already installed. On firmware 9.20, version 01.007.000 is the one that was tested.

1. Download **PPSA05688 version 01.020.000** from PROSPEROPatches or another source. Put every file for that version in one new folder, keep the original filenames and do not mix versions.
2. The download comes in pieces that have to be merged into one package. Use the merge tool from Spotless (needs Python 3.9 or later, run it in a terminal):

   ```sh
   git clone https://github.com/Maksio2019/spotless
   cd spotless
   python3 tools/merge_pkg.py ../spotify-01.020.000 --output ../Spotify-01.020.000-MERGED.pkg --expect-version 01.020.000
   ```

   Replace `../spotify-01.020.000` with the folder from step 1. The tool checks the pieces against their CRC file. [Prepare a Spotify package](https://github.com/Maksio2019/spotless/blob/main/docs/PACKAGES.md) lists the files you need and explains its errors.
3. Install the merged package with your usual package installer.

### 2. Load the card

1. Download `spotify-card.elf` from [Releases](https://github.com/Maksio2019/ps5-spotify-card/releases).
2. Send it to your ELF loader (port 9021) after your other payloads. The menus reload once.
3. Open Control Center > Music on the PS5 once and wait about 10 seconds. It says "Can't load"; that is normal, and it starts Spotify's player.
4. Open Spotify on your phone, on the same network, play a song and pick the PS5.
5. On the PS5, open Control Center > Music > Spotify again and wait for your playlists.

Load the ELF again after each reboot. You do not need the phone again: the card signs in by itself.

To update, load the new ELF. It replaces the one that is running, and the menus reload once. Wait until your playlists open before you load another one.

## Remove

1. Delete the folder `/data/spotify-card` and reboot without loading the ELF.
2. To make the stored login useless, use "Sign out everywhere" on your Spotify account page.

## When something goes wrong

- **"Can't load" the first time:** this is normal until you have signed in. Pick the PS5 in the Spotify app on your phone, then open the card again.
- **"Can't load" later on:** check that the PS5 is online, including any DNS payload you use. Then close the card, wait a minute and open it again. If it stays, pick the PS5 on your phone once more.
- **"You're not signed in":** this is Sony's PSN message. v0.1.0 shows it unless np-fake-signin is running or a USB drive is connected. Update to v0.1.1 or newer.
- **The menus are stuck:** hold the power button until the second beep. Do not load the ELF again before you have reported the problem.
- **Reporting:** attach `/data/spotify-card/log.txt` and `card.txt`, and name your firmware and Spotify version. If you have loaded the ELF again since the problem, attach `log.old.txt` and `card.old.txt` instead; they are from the load before. `card.txt` and `card.old.txt` can contain the IDs of playlists you opened. Never share `login.json` or `shelves.json`.

## How it works

The card asks Sony's servers whether Spotify is linked and what to show. Without PSN those requests fail. The payload places a script in the card that answers only those requests, using content fetched from Spotify for your own account. Sony's music page also refuses to open without PSN, so the script tells that one page that PSN is signed in; the other menus keep the real state. Songs are played by Spotify's own background player on the PS5.

- `js/spcard.js` is the script.
- `payload/main.c` and `payload/remote.h` place it in SceShellUI and put it back when the menus restart.
- `payload/server.c` is a small server on 127.0.0.1 that stores the login for the script. Every request needs a key made at each start.

Your Spotify token is only sent to Spotify. The placeholder PSN token never leaves the console.

## Build

Needs Linux or WSL, [ps5-payload-sdk](https://github.com/ps5-payload-dev/sdk), LLVM and Python 3:

```sh
bash payload/build.sh            # writes out/spotify-card.elf
python3 test/server_test.py      # needs clang-18
```

## Credits

Attaching to SceShellUI and finding the hook are adapted from [ps5-discord-ng](https://github.com/geodox/ps5-discord-ng) (MIT, see `payload/LICENSE.ps5-discord-ng`). `payload/shellui_coord.h` is MIT licensed and comes from the same project.

Not affiliated with Sony or Spotify. No files from either are included.

## License

[MIT](LICENSE).
