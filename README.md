<div align='center'>

[![demo][demo]][demo-link]
[![status][status]][status-link]
[![deploy][deploy]](/)
[![test][tests]][tests-link]

</div>

<div align='center'>
  <a href='/'>
    <img
      src='screenshot.webp'
      alt='Vision Rust at a street crossing: boxes and paths drawn on the video, a count of 4 left and 10 right, the model in use, and a timeline below.'
      width='100%'
    />
  </a>
</div>

<div align='center'>
  <h1>Vision Rust: Live Video Detection</h1>
</div>

<div align='center'>

[![Svelte][svelte]][svelte-link]
[![TypeScript][typescript]][typescript-link]
[![Rust][rust]][rust-link]
[![WebAssembly][webassembly]][webassembly-link]
[![WebGPU][webgpu]][webgpu-link]
[![ONNX Runtime][onnx]][onnx-link]
[![Vite][vite]][vite-link]
[![Vercel][vercel]][vercel-link]

</div>

<div align='center'>
  Paste a YouTube link or open a video, and see what is in it while it plays. Vision Rust finds 80 kinds of everyday things, follows each one, and counts what they do: cross a line, enter an area, stay, gather or touch. All of it runs in the browser, on the viewer's own computer.

[Demo][demo-link] · [Report issue](/issues) · [Suggest something](/issues)

</div>

## Table of Contents

- [Features](#features)
- [How It Works](#how-it-works)
- [How Well It Counts](#how-well-it-counts)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Running locally](#running-locally)
  - [Build](#build)
- [Environment Variables](#environment-variables)
- [Project Structure](#project-structure)
- [Demo](#demo)
- [Troubleshooting](#troubleshooting)
- [Acknowledgements](#acknowledgements)
- [Contributing](#contributing)
- [License](#license)

## Features

- [x] Live detection of 80 kinds of things in a YouTube video, a video file or a camera
- [x] Boxes, names and paths right on the video, also in a picture as large as the window
- [x] Walks through New York, Los Angeles, Edinburgh and Wengen to try with one click
- [x] Follows each thing from picture to picture, also when something passes in front of it for a moment
- [x] Patterns in plain words: "Tell me when a vehicle crosses a line"
- [x] A pattern added later also counts what has already gone by
- [x] A timeline of threads: the slope shows which way each thing went, and how fast
- [x] A click on the timeline or on a match goes to that moment
- [x] Find anything by typing it, such as "yellow taxi", and use it in patterns
- [x] Draw a box around something and follow it. After a scene cut it is found again from a similar view
- [x] Runs on the graphics card with WebGPU. Phones, and computers without one, use the processor
- [x] Shows which models run, how busy they are and how much memory they hold
- [x] As quick after an hour as in the first minute, and starts again by itself when something gets stuck
- [x] Checks the detector on a photo with known contents before trusting it
- [x] Every video waits until the detector is ready, so nothing goes by unseen
- [x] No server, no upload: pictures are looked at and dropped right away
- [x] Fits a phone screen, works with the keyboard, and has a light and a dark look

## How It Works

1. **Seeing the video.** A page may not read the pictures of a YouTube player. In Chrome and Edge the viewer can share the tab with the page, which then narrows the view to the player with [Element Capture](https://developer.chrome.com/docs/web-platform/element-capture). What is drawn on top of the player stays out of that view, so the boxes can sit right on the video. The whole player has to be visible for this, which is why the page fits the window without scrolling. Mind that [YouTube's player rules](https://developers.google.com/youtube/terms/required-minimum-functionality) do not allow anything on top of an embedded player.
2. **Finding things.** A WebGPU shader shrinks each frame straight into the model's input, and [RF-DETR nano](https://github.com/roboflow/rf-detr) finds the things in it. A phone uses the smaller [D-FINE nano](https://github.com/Peterande/D-FINE) on its processor, which is about four times as quick there and needs less memory. When the computer falls behind, frames are skipped and never queued. Repeated pictures, and more than about 30 a second, are left out to spare the graphics card. In Chrome and Edge the models run in hidden frames on the page's own thread, not in workers: Chrome is trying out a feature for workers, `WebGPUMultithreadDawnWireOnWorkers`, that can lock up the whole page for good. [open-model.ts](src/lib/engine/open-model.ts) tells more. A picture holds the page up for about 5 ms at a time.
3. **Following and counting.** A small Rust core, compiled to WebAssembly, links the boxes from frame to frame, checks the patterns and keeps a log of names, places and times. When a car passes behind another one, the core remembers its full size and trusts only the edges in sight. A new pattern is replayed over the log, so counting afterwards gives the same answer as counting live. The page itself only gets the counts, the newest 60 matches and the part of the timeline it shows, so its work does not grow with the video. After a simulated hour of the busy crossing, with 42,700 matches, one update takes 1.5 ms.

| Job                      | Model                                                                            | Download                                            | Licence    |
| :----------------------- | :------------------------------------------------------------------------------- | :-------------------------------------------------- | :--------- |
| 80 everyday things       | [RF-DETR nano](https://github.com/roboflow/rf-detr)                              | 25 MB (108 MB exact, 29 MB without a graphics card) | Apache-2.0 |
| The same on a phone      | [D-FINE nano](https://github.com/Peterande/D-FINE)                               | 5 MB                                                | Apache-2.0 |
| Typed words              | [OWLv2 base](https://huggingface.co/google/owlv2-base-patch16-ensemble)          | 128 MB, on first use                                | Apache-2.0 |
| Following a marked thing | [EdgeTAM](https://huggingface.co/litert-community/MediaPipe-MaskTracker-EdgeTAM) | 37 MB, on first use                                 | Apache-2.0 |
| Finding it after a cut   | [DINOv2 small](https://huggingface.co/facebook/dinov2-small)                     | 17 MB, on first use                                 | Apache-2.0 |

What they hold while they run, as the page measures it. The browser itself needs more on top, for the video for example.

| Running                         | Memory | Graphics memory |
| :------------------------------ | :----- | :-------------- |
| The detector, quick version     | 77 MB  | 92 MB           |
| The detector, exact version     | 248 MB | 175 MB          |
| Typed words, on top             | 422 MB | 298 MB          |
| Marks, with both models, on top | 66 MB  | 172 MB          |

The models for words and marks are put away 30 seconds after the last word or mark is removed. During an hour of a real YouTube walk in Chrome, everything together grew from 91 to 101 MB, because the page keeps a log of what it found.

## How Well It Counts

In the sample clip, 15 vehicles cross the line. That was counted by hand, frame by frame. Four of them pass behind a nearer car, and one of those cannot be seen at all while it crosses.

| Computer                                   | Pictures a second         | Counted        |
| :----------------------------------------- | :------------------------ | :------------- |
| With a graphics card (GeForce RTX 4070 Ti) | 24, every one in the clip | 13 or 14 of 15 |
| Processor only (Core i9-13900K)            | 7                         | 13 or 14 of 15 |

None of these runs counted a vehicle that was not there. Jumping back and watching a part again gives the same count.

Twelve different YouTube videos in a row, among them city walks, a talk, films and music videos, ran at 24 to 31 pictures a second for about 24 seconds each. Only one very old clip ran at 14. With the processor slowed down on purpose, it was still 24 pictures a second at half the speed, 13 at a quarter and 7 at a sixth. The graphics card stayed as fast as before in that test, so a real slow laptop is not measured yet, and the counts were only checked by hand in the sample.

The tracker was tuned on the detector's stored answers for every picture of the clip, at five places on the road and at five speeds. Replaying the whole clip takes less than a tenth of a second.

A thing you mark is only found again when it looks nearly the same. In the sample that never picked a wrong car, except between two black cars that look like twins. The price is that a car seen from a new side stays "not in sight". People may look a little less alike, because they dress differently.

## Tech Stack

- [Rust](https://rust-lang.org/)
- [WebAssembly](https://webassembly.org/)
- [TypeScript](https://www.typescriptlang.org/)
- [Svelte 5](https://svelte.dev/)
- [WebGPU](https://www.w3.org/TR/webgpu/)
- [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/)
- [MediaPipe](https://developers.google.com/edge/mediapipe/solutions)
- [Vite 8](https://vite.dev/)
- [Bun](https://bun.sh/)
- [Vitest](https://vitest.dev/)
- [Playwright](https://playwright.dev/)
- [Vercel](https://vercel.com/)

## Getting Started

### Prerequisites

- [Bun](https://bun.sh/) and Node.js 22.12 or newer
- Chrome or Edge on a computer, to use YouTube videos
- [Rust](https://rust-lang.org/tools/install/), only to change the core. The compiled core is part of the repository.

### Installation

```bash
git clone https://github.com/wrujel/vision-rust.git
cd vision-rust
bun install
```

### Running locally

```bash
bun run dev
```

Open [http://localhost:5173](http://localhost:5173) with your browser to see the result.

### Build

```bash
bun run build
```

| Command                 | Action                                                             |
| :---------------------- | :----------------------------------------------------------------- |
| `bun run core`          | Compiles the Rust core to `src/lib/core/core.wasm`                 |
| `bun run core:test`     | Tests the Rust core                                                |
| `bun run core:lint`     | Looks for common mistakes in the Rust core                         |
| `bun run check`         | Checks all types                                                   |
| `bun run lint`          | Looks for common mistakes                                          |
| `bun run test`          | Tests the web code, together with the compiled core                |
| `bun run test:coverage` | The same, and shows which lines the tests reach                    |
| `bun run test:e2e`      | Tests the page in Chrome, with stand-ins for the model and YouTube |
| `bun run test:real`     | Tests the real models. Needs a graphics card and a large download  |

The core needs the WebAssembly target once: `rustup target add wasm32-unknown-unknown`. To run the browser tests in Edge, set `BROWSER=msedge`.

## Environment Variables

This project does not require any environment variables for basic usage.

## Project Structure

```
vision-rust/
├── .github/workflows/     # Tests and checks on GitHub
├── core/                  # Rust: tracking, patterns, timeline
│   └── src/
├── src/
│   ├── components/        # The screen
│   └── lib/
│       ├── core/          # The door between TypeScript and Rust
│       ├── engine/        # The models and frame preparation
│       ├── sources/       # YouTube, files and camera
│       └── session.svelte.ts
├── tests/                 # Unit tests
├── e2e/                   # Browser tests
├── public/                # Sample clip and test photo
├── scripts/               # Building the core, serving the model runtimes
└── vercel.json
```

## Demo

[https://vision-rust-eta.vercel.app][demo-link]

## Troubleshooting

<details>
<summary>The page cannot look at a YouTube video</summary>

That needs Chrome or Edge on a computer. In the browser's question, choose "This tab"; sharing a window or the whole screen does not work. Browser panes inside other apps often refuse without asking, and the page says so. Some videos do not play on other sites because their owner turned that off.

</details>

<details>
<summary>The boxes stop</summary>

The line under the video says what the page waits for. When the detector or the view of the tab gets stuck, the page starts it again within about fifteen seconds. In a window too small for the whole page, the detector rests while part of the YouTube player is scrolled away.

</details>

<details>
<summary>Nothing is found</summary>

The detector knows 80 kinds of everyday things, but no houses or trees, for example. For anything else, type a word under "Look for something else".

</details>

<details>
<summary>YouTube's own full-screen button is missing</summary>

It would show the player without the boxes. "Large picture" fills the window and keeps them, and F11 hides the rest of the browser.

</details>

<details>
<summary>YouTube stops after a while in an automated browser</summary>

YouTube limits browsers that are driven by a program. That is why the browser tests use a stand-in player. Check real videos in your own browser.

</details>

<details>
<summary>It is slow, or it says it runs on the processor</summary>

Another program may be using the graphics card, such as a game or a 3D tool. The page then says that it is slower than usual, and it gets quicker again by itself once that program is done. If it moved to the processor in the meantime, press "Try the graphics card again" under "What is running".

If the browser finds no graphics card it can use, check `chrome://gpu` for WebGPU, and update the graphics driver. On the processor the detector still works, with about 7 pictures a second on a fast one.

</details>

<details>
<summary>A model file loads but finds nothing</summary>

Some compressed files of RF-DETR do that without any error, which is why every start checks a photo first. Before you add another file to `src/lib/engine/models.ts`, let it pass that check on the graphics card and on the processor.

</details>

## Acknowledgements

- Sample clip: [Diagonal crosswalk at Yonge and Dundas](https://commons.wikimedia.org/wiki/File:DiagonalCrosswalkYongeDundas.webm) by Raysonho, CC0
- The tracker follows the ideas of [ByteTrack](https://arxiv.org/abs/2110.06864) and [C-BIoU](https://arxiv.org/abs/2211.14317)
- The timeline borrows from the graphic train schedules of the 19th century

## Contributing

Contributions are always welcome!

1. Fork the project
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a pull request

## License

Distributed under the Apache License 2.0. See [LICENSE](/LICENSE) for details.

[demo]: https://img.shields.io/badge/🚀%20Live%20Demo-000000?style=for-the-badge&&logoColor=white&color=0a6bdb
[demo-link]: https://vision-rust-eta.vercel.app
[status]: https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fwrujel%2Fmonitor-repos%2Fmain%2Fdata%2Fvision-rust.json
[status-link]: https://github.com/wrujel/monitor-repos
[deploy]: https://img.shields.io/github/deployments/wrujel/vision-rust/production?style=for-the-badge&label=Deploy
[tests]: https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fwrujel%2Fmonitor-tests%2Fmain%2Fdata%2Fvision-rust.json
[tests-link]: https://github.com/wrujel/monitor-tests
[svelte]: https://img.shields.io/badge/Svelte-FF3E00?style=for-the-badge&logo=svelte&logoColor=white
[svelte-link]: https://svelte.dev/
[typescript]: https://img.shields.io/badge/Typescript-007ACC?style=for-the-badge&logo=typescript&logoColor=white&color=blue
[typescript-link]: https://www.typescriptlang.org/
[rust]: https://img.shields.io/badge/Rust-000000?style=for-the-badge&logo=rust&logoColor=white
[rust-link]: https://rust-lang.org/
[webassembly]: https://img.shields.io/badge/WebAssembly-654FF0?style=for-the-badge&logo=webassembly&logoColor=white
[webassembly-link]: https://webassembly.org/
[webgpu]: https://img.shields.io/badge/WebGPU-005A9C?style=for-the-badge&logo=webgpu&logoColor=white
[webgpu-link]: https://www.w3.org/TR/webgpu/
[onnx]: https://img.shields.io/badge/ONNX%20Runtime-005CED?style=for-the-badge&logo=onnx&logoColor=white
[onnx-link]: https://onnxruntime.ai/
[vite]: https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white
[vite-link]: https://vite.dev/
[vercel]: https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white
[vercel-link]: https://vercel.com/
