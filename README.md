# Trio

A private home for your own movies, TV shows and anime. Trio reads the video folders on your PC, finds
the posters and details, and plays everything in the player you already use, while keeping your place.

![Trio's home page: a film, a show and an anime to resume, with your own list below](docs/home.webp)

**A film.** The ring shows how far you are.

![The page of a film: its details, Resume, and a ring around its picture](docs/film.webp)

**A TV show.** Episodes you haven't seen show a number instead of a picture, so nothing is given away.

![The page of a TV show: watched episodes, where to continue, and what comes next](docs/show.webp)

## Start

1. On this page, choose **Code**, then **Download ZIP**. Unpack it in a folder of its own, not in the
   one with your videos.
2. Double-click **`Open Trio.cmd`**, or **`Trio.exe`** for an icon next to the clock without a window.
   Trio needs [Node.js](https://nodejs.org) 22 or 24 and [FFmpeg](https://ffmpeg.org). If you don't
   have them, it asks and installs them for you. The first start takes a few minutes.
3. Your browser opens at http://127.0.0.1:8740. Choose a folder with videos. If it is on the same drive
   as Trio, you are asked to allow that first.

**Stop:** close the Trio window, or right-click the icon next to the clock and choose Exit. Closing the
browser tab doesn't stop it.

**Update:** stop Trio, download the ZIP again and unpack it over the old folder. Your settings and
progress stay.

**Remove:** stop Trio and delete its folder. Your progress goes with it, your videos stay.

## Players

Your place is kept with VLC, mpv, MPC-HC and MPC-BE. Other players work too, but can't say where you
stopped. Choose one in Settings.

## Phones and tablets

<img src="docs/phones.webp" width="480" alt="Trio on a phone: the home page, and the page of an anime">

Turn it on in Settings, then point the phone's camera at the QR code. That signs it in. You can also
type the address and the PIN shown there. If Windows asks, allow Node.js on private networks. The
connection isn't encrypted, so use it on your home network only.

Videos aren't converted. Many MKV files, and H.265 or Dolby sound, don't play in a phone's browser;
the page then offers to open them in VLC. Your place isn't kept there.

## When something is wrong

- **New videos don't show up:** choose the round arrows at the top, then Update now. Trio looks by
  itself when it starts, but not again within 12 hours.
- **A title is wrong, or wasn't found:** look under **Titles to check**. Confirm it, choose another, or
  name it yourself. Something that goes with a show, like a TV film or a New Year's special, can be
  added to its specials there.
- **A title is in the wrong category:** open it, then More, Change category.
- **Lengths and picture sizes are missing:** FFmpeg wasn't found. Start Trio again and let it install
  that.
- **Port 8740 is used by another program:** close that one, or add `"port": 8750` to
  `trio.config.json`.

## Names it understands

`Show.S01E02.mkv`, `Show - 02 [1080p].mkv`, `Show 第2話.mkv`, `Show #079.mkv`, `Film.2024.2160p.mkv`,
and season folders. Plain numbers, like `Show 02.mp4`, work when there are three or more episodes.

Videos under 20 MB are left out, and so are discs copied as folders (BDMV or VIDEO_TS).

**Videos in RAR files** are listed and played too, without unpacking them, once you turn that on under
Settings › Folders. Archives that are compressed or have a password are left out.

## Posters and details

You don't need any key. Only titles and years are sent, as read from the names of your files and
folders. Full file names and paths never are.

| Source | For | Key |
| --- | --- | --- |
| [TVmaze](https://www.tvmaze.com) | TV shows | None |
| Cinemeta, the public list of [Stremio](https://www.stremio.com) | Films, and shows TVmaze doesn't have | None |
| [MyDramaList](https://mydramalist.com) | Films and shows from Asia, and their cast. It has no service for programs, so its pages are read, slowly | None |
| [AniList](https://anilist.co) | Anime | None |
| [MyAnimeList](https://myanimelist.net) | Rare anime, only when you look for it yourself. You can also paste a link | None |
| [Wikidata](https://www.wikidata.org) | Names in other languages | None |
| [TMDB](https://www.themoviedb.org/settings/api) | Asked first when you have a key | Optional |

This product uses the TMDB API but is not endorsed or certified by TMDB.

## Settings and progress

Settings are in `trio.config.json`; posters, details and your progress are in `data`.

## Docker

Make a file called `.env` next to `docker-compose.yml`:

```ini
TRIO_LIBRARY=/path/to/videos
# Only for phones: the address of this computer on your home network
TRIO_LAN_ADDRESS=192.168.1.20
```

Run `docker compose up -d --build`, open http://127.0.0.1:8740 on that same computer and choose
`/library`. Videos play in the browser, as a container can't open a player on your PC. Settings and
progress are in the volume `trio`.
