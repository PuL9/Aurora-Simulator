**This simulator is 100% AI-generated using Astra 6.3 MAX and Opus 5.3 xHigh.
I was lucky enough to witness a Kp 7 auroral substorm and used my own photos and videos as visual references.
The AI also reviewed over 600 scientific papers on auroral physics, solar wind interactions, magnetospheric dynamics, atmospheric emissions, and the lifecycle of geomagnetic substorms.
I have not seen (nor did I search for) any other Northern Light simulators, but I am confident that this one is VERY close to reality**

# Aurora Simulator

Explore the northern lights over **Vatnsnes, Iceland** in real time with WebGL 2.

![A green auroral curtain curls above a snow-covered coastal road in Vatnsnes, Iceland](Aurora-Web/docs/aurora.jpg)
![Faint aurora](Aurora-Web/docs/aurora-kp4.jpg)

*Captured in the simulator during the expansion of a substorm at Kp 7.*

Aurora Simulator lets you hold the planetary Kp index steady and watch a local arc brighten, curl and fade. Follow live space weather from NOAA or take control of the solar wind and see how the same sky responds.

## Run it locally

Download the repository as a ZIP, extract it and open **`index.html`** in a recent version of Chrome or Edge with WebGL 2 enabled. Keep the files together. There’s no build step, and manual controls work offline.

## Trigger a substorm at Kp 5

1. Move the **Kp** slider to **5**.
2. Open **Solar wind** and select **Manual**. This enables **Wind-driven** storms automatically.
3. Choose **Reset wind**, then set **Bz** to **−22 nT**.
4. Watch **Stored energy** rise. At the default **60×** speed, an empty magnetotail reaches the model’s onset threshold in about **13 seconds**.

Keep Kp fixed as the arc brightens and folds. For a second experiment, compare **North +10** and **South −10**. Both presets hold the wind speed at 600 km/s and change only the direction of the magnetic field.

## Explore the controls

| Control | What you can do |
| --- | --- |
| **Live Kp** | Follow NOAA’s planetary Kp estimate. Move the slider to take manual control. |
| **Solar wind** | Use NOAA measurements, generate a wind pulse, edit seven inputs or isolate the effect of Kp. |
| **Energy** | Start a storm by hand, let the wind trigger it or choose **Direct** to set the phase, stored energy and particle properties. |
| **View** | Drag the sky or use the arrow keys. Hold `Shift` for larger steps. Press `Home` to face Hindisvík Bay again. |

## How the sky responds

The model uses wind speed and the magnetic field components **By** and **Bz** to estimate how much power enters Earth’s magnetosphere. Some energy dissipates, and the rest builds up in the magnetotail. During a substorm, the model releases that energy, changing the brightness and motion of the aurora.

Manual inputs apply immediately at Earth. For NOAA measurements, the simulator estimates travel time from the upstream spacecraft. The **950 TJ** onset threshold is a modeling choice based on one observed event. Real onset conditions vary.

> The sky is simulated. Live measurements supply inputs, and the resulting display cannot predict local aurora visibility.

## Data and credits

- **Space weather** · NOAA Space Weather Prediction Center — [planetary Kp](https://services.swpc.noaa.gov/json/planetary_k_index_1m.json), [magnetic field](https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json) and [solar wind plasma](https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json).
- **Terrain** · Adapted from ÍslandsDEM 1.0, © Náttúrufræðistofnun, Veðurstofa Íslands and Polar Geospatial Center, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Snow and shoreline details are simulated.
- **Roads** · © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the Open Database License.
- **Stars** · Yale Bright Star Catalogue (BSC5) via Kitt Peak National Observatory.
