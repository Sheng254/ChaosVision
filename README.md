<div align="center">

# ChaosVision

**See the exact moment order turns into chaos.**

An interactive chaos theory visualiser that runs in your browser.

[![Open the app](https://img.shields.io/badge/Open_the_app-f0a23c?style=for-the-badge)](https://sheng254.github.io/ChaosVision/)
[![MIT License](https://img.shields.io/badge/License-MIT-6aa9c4?style=for-the-badge)](LICENSE)

[![ChaosVision: the Lorenz attractor tumbling in 3D, drawn with a quarter of a million particles](assets/hero.webp)](https://sheng254.github.io/ChaosVision/)

Nothing to install. Open the link and play.

</div>

## What is this?

ChaosVision is an interactive atlas of chaos theory, the maths of exact rules that still can't be predicted.

The equations behind weather, a double pendulum or a firing neuron each have a few numbers in them, called parameters. Change one a little and a calm, repeating loop breaks into chaos. It never repeats, and two starts a hair apart end up nowhere near each other. That's the butterfly effect.

I built it because every article shows the same frozen butterfly. I wanted to change the numbers myself and see exactly where order breaks into chaos. Also, this maths is beautiful.

## How the map works

Every system has parameters, the numbers in its equations. The map is a grid of values for two of them. Moving right raises one, moving up raises the other, and each point is coloured by how the system behaves there.

- **Blue** is order. The motion settles into a repeating pattern.
- **Amber** is chaos. The motion never repeats.
- **The dot** is the current setting. Drag it and the 3D view updates live.

The boundary between the colours is where order turns into chaos.

## The systems

ChaosVision comes with 27 classic chaotic systems, and you can type in your own.

Here are 12 of them:

![Twelve of the 27 built-in systems](assets/gallery.jpg)

## Try it in 30 seconds

1. [Open the app](https://sheng254.github.io/ChaosVision/). You land on the Lorenz attractor.
2. Drag the dot on the map from amber into blue. The butterfly calms down and turns blue.
3. Press <kbd>S</kbd> to hear it. Blue repeats a tune. Amber never does.
4. Press <kbd>→</kbd> for the next system.

## Features

- **Live chaos map.** Shows where a system is orderly and where it's chaotic, computed on your GPU in about a second.
- **Instant verdict.** A label under the map says whether the current setting is chaotic, orderly, or flies off to infinity.
- **Real-time 3D.** Hundreds of thousands of particles trace the system as you change it.
- **Sound.** One path through the system is highlighted and turned into music. Orderly settings repeat a melody. Chaotic ones never do.
- **Custom equations.** Type in your own system. Any new letter in it, like `a` or `k`, gets its own slider.
- **Shareable links.** The URL saves everything on screen, so a link opens exactly your view.

## Is the maths right?

`npm test` measures the largest Lyapunov exponent λ₁, the rate at which two nearly identical starts drift apart. For the 11 systems with published values, every result agrees with the literature to within 1.5%. Another 13 are checked to be chaotic at their default settings.

Each system's equations are written once. The same source generates both the CPU code and the GPU shader, so the two can never disagree.

<details>
<summary>Method and results</summary>

| System | Parameters | Published λ₁ | Measured λ₁ | Difference |
| :--- | :--- | ---: | ---: | ---: |
| Lorenz | σ=10, ρ=28, β=8/3 | 0.9056 | 0.9066 | +0.1% |
| Rössler | a=b=0.2, c=5.7 | 0.0714 | 0.0710 | −0.6% |
| Halvorsen | a=1.27 | 0.7899 | 0.7859 | −0.5% |
| Thomas | b=0.18 | 0.0349 | 0.0351 | +0.7% |
| Chen | a=35, b=3, c=28 | 2.0272 | 2.0347 | +0.4% |
| Chua | α=9, β=100/7 | 0.3271 | 0.3258 | −0.4% |
| Sprott jerk | a=2.017 | 0.0551 | 0.0559 | +1.5% |
| Hénon | a=1.4, b=0.3 | 0.4192 | 0.4185 | −0.2% |
| Lozi | a=1.7, b=0.5 | 0.4702 | 0.4702 | 0.0% |
| Ikeda | u=0.9 | 0.507 | 0.5083 | +0.3% |
| Logistic | r=4 | ln 2 = 0.6931 | 0.6931 | 0.0% |

Exponents use the natural logarithm, per unit time for flows and per iteration for maps.

**Method.** λ₁ is computed in double precision with the two-trajectory method of Benettin et al. Flows are integrated with fourth-order Runge-Kutta at a fixed step, so results do not depend on frame rate. Each run discards a 5,000-step transient, then averages over 6,000 time units for flows (60,000 for Thomas) or 400,000 iterations for maps.

**Precision.** The verdict under the map uses the same method with a shorter run. The map itself runs on the GPU in 32-bit floats with shorter runs still, so it shows the overall structure reliably, but single pixels near a boundary can be wrong.

**References**

- J. C. Sprott, *Chaos and Time-Series Analysis*, Oxford University Press, 2003.
- J. C. Sprott, "Some simple chaotic jerk functions", *American Journal of Physics* 65, 537 (1997).
- G. Benettin, L. Galgani, A. Giorgilli and J.-M. Strelcyn, *Meccanica* 15, 9 (1980).

</details>

<details>
<summary>All 27 systems</summary>

**Flows** Lorenz, Rössler, Chen, Chua circuit, Rikitake dynamo, Thomas, Halvorsen, Aizawa, Dadras, Sprott jerk, Nosé-Hoover, Hénon-Heiles, Duffing oscillator, forced Van der Pol, Hindmarsh-Rose, double pendulum.

**Maps** logistic, Gauss, circle, Hénon, Lozi, Ikeda, standard, Tinkerbell, Clifford, De Jong, Gumowski-Mira.

Each one is there because it shows a different way order turns into chaos. Definitions and credits are in [`src/core/catalog.js`](src/core/catalog.js).

</details>

<details>
<summary>Controls</summary>

| Do this | To get this |
| :--- | :--- |
| Drag the picture | Turn it. Shift-drag moves it. Double-click resets |
| Scroll | Zoom the picture, or the map under the pointer |
| Drag the map | Change two parameters at once |
| <kbd>←</kbd> <kbd>→</kbd> | Previous or next system |
| <kbd>/</kbd> or <kbd>⌘K</kbd> | Find a system |
| <kbd>S</kbd> | Sound on or off |
| <kbd>Space</kbd> | Pause |
| <kbd>R</kbd> | Restart the picture |
| <kbd>A</kbd> | Auto-rotate |
| <kbd>H</kbd> | Hide the controls |
| <kbd>?</kbd> | Help |

</details>

## Write your own

Press *Edit the equations* to change the current system, or pick *New flow* or *New map* from the system list to start fresh. Each variable gets its own box. The app shows the left side, and you type the right.

This is the Lorenz system. You type only the part after each `=`.

```
dx/dt = σ(y - x)
dy/dt = x(ρ - z) - y
dz/dt = x*y - β*z
```

- Any letter that isn't a variable, like `σ` or `ρ` here, gets its own slider.
- You can use up to 16 parameters.
- The address bar keeps your equations, so the link shares them.

## Run it locally

```bash
git clone https://github.com/Sheng254/ChaosVision.git
```

```bash
cd ChaosVision && python3 -m http.server 4173
```

Open `http://localhost:4173`. Plain JavaScript, no build step, no dependencies. Needs a browser with WebGL2. Run `npm test` with Node 20 or later.

## Contributing

A new system is one object in [`src/core/catalog.js`](src/core/catalog.js). Bug reports and pull requests are welcome.

If you enjoyed it, a star helps other people find it.

## License

[MIT](LICENSE) © 2026 Sheng254
