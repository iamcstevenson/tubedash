# Summary comparison: Claude vs. local models (Ollama)

> Background for choosing Claude. These tests summarized transcripts. Tubedash no longer reads transcripts, because YouTube now refuses automated transcript requests, so Gemini summarizes from the video and Claude from the description.

Five recent videos, the same 3–5 line prompt, and the same transcript and creator description for each model. Every specific claim was checked against the transcript.

| Model | Runs on | Mistakes | Specific? (names, prices, verdict) | Followed the 3–5 line format |
|---|---|---|---|---|
| **Claude Sonnet** | your Claude plan | 0 of 5 | Best: always had the verdict and key numbers | Yes, with the final prompt |
| **Claude Haiku** | your Claude plan (much lighter) | 1 of 5 | Very good | Mostly (Tubedash fixes it) |
| **Gemma 3 12B** | your Mac, free | 0 of 5 | Weak: often left out the verdict, price or main findings | Mostly |
| **Qwen 3 8B** | your Mac, free | 2 of 5 | Generic | No (Tubedash fixes it) |

**Verdict:** the local models are fine for "roughly what's this about", but they regularly leave out the part you'd decide on (the verdict, the price, the key findings), and the smaller one gets facts wrong. Tubedash uses Claude Sonnet by default. Haiku is a good lighter option if you want to stretch your plan's usage.

Speed doesn't matter here: summaries run in the background. Claude took about 10 seconds a video. The local models took 1–6 minutes in this test, but that was on a cloud server with no GPU; a Mac with Apple silicon would be several times faster.

Test videos: two MKBHD reviews (one 35-minute, 5,600-word transcript), a Vsauce video, and two Kurzgesagt Shorts. More channels were blocked from the test server by YouTube, so variety is limited. 


## iPhone Duo Review: First Generation Fun!

Marques Brownlee · [watch](https://www.youtube.com/watch?v=ESABTN4VtrA) · 5,590-word transcript

**Claude Sonnet** · ✅ accurate, has the verdict, price, cameras and app problems

> Marques spent about a week and a half with Apple's first folding iPhone, the $2,000 Duo. He calls it polished around the edges but rough at the core.
> The hardware is the fun part: a variable-weight hinge, IP68 rating, a 7.6-inch 120Hz nanotexture inner OLED he calls the highlight, and all-day battery from about 4,900mAh. It is also thicker and heavier than Samsung's Z Fold 8, and the under-display selfie camera is bad.
> There is no Face ID, and a built-in fingerprint delay makes unlocking feel slow. The rear cameras are roughly 17e-level, with no zoom and no ProRes or log.
> The biggest problem at launch is apps. Most, including Spotify, Google Maps and Discord, aren't optimized for the Duo's right-side button layout, so they look unfinished, though Instagram and Carrot Weather have already updated. He expects much better support within about six months.
> It shines at split-screen app pairs, the half-open hinge, automatic StandBy and seamless open/close continuity.
> His verdict is that it's a fun "iPad mini in your pocket" for people who don't mind the price and the compromises. Most others, and anyone who wants top cameras, should probably skip it.

**Claude Haiku** · ✅ accurate, has the verdict

> Marques Brownlee spends about a week and a half with Apple's first folding iPhone, the Duo, and finds it polished at the edges but rough at the core.
> The 7.6-inch 120Hz inner display, sturdy variable-weight hinge, and smooth animations stand out, while the phone is thicker and heavier than rival foldables and has no Face ID.
> Many major apps aren't optimized for the wider screen yet, though side-by-side apps and the halfway-open mode work well.
> The cameras are solid but not Pro-level, the under-display selfie camera is poor, and the battery easily lasts a full day.
> His verdict is that it's fun for buyers who can afford $2,000 and like the idea, but most people should skip it and wait for a second generation.

**Gemma 3 12B (Ollama)** · ⚠️ correct but vague: no price, cameras or verdict

> The iPhone Duo is Apple's first folding phone, years behind competitors but novel for many users.
> It's polished around the edges with clever animations and a great hinge, but feels thick and heavy compared to newer foldables.
> Apps are currently unoptimized, hindering the experience, but the inner display and hinge are highlights, making it a fun, albeit pricey, device.

**Qwen 3 8B (Ollama)** · ⚠️ correct, generic, no clear verdict

> Marques Brownlee reviews the first-generation iPhone Duo, calling it a polished but rough-around-the-edges foldable. The phone features a 7.6-inch 120Hz OLED inner display with excellent brightness and a sleek, titanium frame, though it's thicker and heavier than competitors like the Samsung Z Fold 8. The hinge is sturdy and variable in weight, offering smooth opening and closing with satisfying feedback. The camera is basic and underwhelming, but the phone excels at multitasking with two apps side by side. However, the app ecosystem is not yet optimized for the Duo, leading to a clunky user experience. Despite its flaws, the Duo is fun to use and represents Apple’s bold attempt at a foldable iPhone, though it may not be ideal for everyone due to its price and lack of Face ID.

## Macbook PROLED XDR Impressions: They Said They Wouldn't!

Marques Brownlee · [watch](https://www.youtube.com/watch?v=2reQut8WNGc) · 2,244-word transcript

**Claude Sonnet** · ✅ accurate, most detail

> Apple's first touchscreen MacBook Pro keeps the 14- and 16-inch sizes. It adds a tandem OLED display with roughly 10 million to 1 contrast, deep blacks and far less blooming. Starting price is $2,900.
> Brownlee says the touchscreen is the least interesting part: it's responsive and multi-finger, with swipe-down Spotlight/Siri from the Dynamic Island and window flinging. It still solves nothing other laptops haven't, and the hinge still wobbles.
> Other changes include thinner bezels, a Dynamic Island in place of the notch (still no Face ID), better speakers, and no Apple Pencil support. The 14-inch drops from 3.5 to 3 pounds, and the 16-inch loses almost a pound. The glowing Apple logo is back and tracks display brightness.
> His verdict is that this is just an option, not a re-architected Mac. He'd upgrade for the OLED and the weight, though iOS app developers testing in the Xcode simulator might find touch useful.
> He's considering a full review, possibly against the new RTX Spark laptops and the touchscreen Surface Ultra.

**Claude Haiku** · ✅ accurate

> Apple's new MacBook Pro with a touchscreen, the PROLED XDR display, starts at $2,900 and is a bit thinner, lighter, and more expensive than before.
> Marques Brownlee calls the touchscreen an ergonomic dud for a vertical display, though it works responsively and is mainly interesting for poking at the iPhone simulator in Xcode.
> He says the tandem OLED's deep blacks and roughly 10-million-to-1 contrast are the real draw, along with the weight drop from 3.5 to 3 pounds on the 14-inch model.
> He sees the touch display as an option rather than a redesign, since most Mac apps still assume a keyboard and trackpad, and there's still no Face ID or Apple Pencil support.
> The glowing Apple logo returns and matches the screen's brightness, which Brownlee notes took extra engineering because OLED has no backlight.

**Gemma 3 12B (Ollama)** · ⚠️ correct but thin: no price, weight or verdict

> The new MacBook Pro features a tandem OLED display, thinner bezels, and a slightly curved design.
> Apple reintroduced the glowing Apple logo on the back, matching its brightness to the display.
> Despite the touchscreen functionality, Marques Brownlee found it ergonomically awkward and not particularly useful beyond iOS app development.

**Qwen 3 8B (Ollama)** · ❌ says $2,999: the video says $2,900

> Marques Brownlee reviews Apple's new MacBook Pro with a touchscreen OLED display. The laptop is thinner, lighter, and starts at $2,999, featuring a 10 million to 1 contrast ratio and curved corners. The touchscreen is responsive but ergonomically uncomfortable, with no Face ID or Apple Pencil support. Brownlee prefers the OLED and weight savings over the touchscreen, calling it an optional feature rather than a transformative upgrade.

## The Disturbing Sound The FBI Used At Waco

Vsauce · [watch](https://www.youtube.com/watch?v=2McJ8QpzSWo) · 527-word transcript

**Claude Sonnet** · ✅ accurate

> Many audio clips online that claim to be the FBI's Waco recordings are really sound design from the 2018 TV mini-series Waco.
> The video traces the real audio through a Deseret News article from November 3, 1995. It says Senator Orrin Hatch played the taped screams of slaughtered rabbits at a Senate hearing.
> C-SPAN's searchable transcript points to 31:29 of the day-two hearing, but that timestamp is wrong. The tape is actually played at about 28 minutes.
> The FBI broadcast it at night alongside jet noise, pop music and Buddhist chanting to keep the Branch Davidians sleepless and anxious enough to surrender.
> The video calls the tactic highly controversial, since the compound held children and the FBI believed David Koresh was unstable. It ends by noting that the divisions behind Waco, Ruby Ridge and Oklahoma City are still with us.

**Claude Haiku** · ✅ accurate

> Vsauce's video digs into the sound the FBI blasted at the Branch Davidians during the 1993 Waco siege, and how he tracked down the real audio.
> Searching the 1995 Senate hearing on C-SPAN, he found the tape of slaughtered rabbits that Senator Orrin Hatch played, and he notes that the C-SPAN timestamp is wrong, so the clip is about 28 minutes in rather than 31.
> He concludes that the sleep-deprivation tactic was highly controversial, since the compound held children and the FBI was trying to raise the anxiety of a man they considered unstable.
> He also argues that the social divisions behind Waco, Ruby Ridge and Oklahoma City are still with us today.

**Gemma 3 12B (Ollama)** · ✅ accurate, a little generic

> Vsauce investigates the audio the FBI used during the Waco siege.
> The audio, reportedly rabbit screams, was initially difficult to verify due to misinformation.
> The actual recording was found on a 1995 C-SPAN broadcast of a Senate hearing, played by Senator Orrin Hatch.
> The FBI used the sound to raise anxiety and pressure David Koresh and the Branch Davidians into surrender.
> The incident highlights ongoing debates about government power and its impact on society, even decades later.

**Qwen 3 8B (Ollama)** · ✅ mostly accurate

> The video explores the FBI's use of audio recordings during the 1993 Waco siege to disrupt the Branch Davidians. It details how the FBI played tapes of rabbit screams, jet noise, and music to induce sleep deprivation and psychological stress. The creator found the actual audio in a 1995 Senate hearing, where Senator Orrin Hatch played a tape of rabbits being slaughtered. The audio was mislabeled in the C-SPAN transcript, requiring viewers to watch the entire clip to locate the correct moment. The video highlights the ethical controversy of using such tactics against a compound with children.

## What If We Cool Down the Sun?

Kurzgesagt – In a Nutshell · [watch](https://www.youtube.com/watch?v=35No369rmq0) · 224-word transcript

**Claude Sonnet** · ✅ accurate

> Cooling the sun by 30% would cut its power output by about 75%, because hot objects lose energy much faster than their temperature drops. The sun would also shift to an orange-red color.
> Plants mostly use red and blue light, which would weaken, while the dominant infrared light mostly bounces off them. Vegetation as we know it would disappear, and insects and crops would suffer.
> Surface temperatures would fall about 10° in a week, with the oceans' stored heat slowing the drop. Within a year, the average temperature would be well below zero.
> Ice would spread from the poles, glaciers would form on nearly every mountain range, and the ocean surface would freeze over. Reflective ice and snow would make it colder still.
> Only geothermal spots like Iceland, with its 38° thermal springs, would stay livable on this snowball Earth.

**Claude Haiku** · ❌ “Sunlight drops 30%”: the video says the Sun is 30% cooler and 75% dimmer

> Sunlight drops 30% and the Sun's output falls about 75%, turning it orange-red, which would stop most plant life, which relies on red and blue light, and hurt everything that depends on it from insects to crops.
> Surface temperatures would fall about 10°C within a week, and after a year the global average would sit well below zero as ice spreads from the poles and the oceans freeze over.
> Ice reflects more sunlight than soil, so the cooling feeds on itself, leaving geothermal spots like Iceland as the only safe places on this "snowball Earth."

**Gemma 3 12B (Ollama)** · ✅ accurate, short

> Cooling the sun by 30% would dim it by 75% due to the power-temperature relationship.
> Plant life would collapse as red and blue light diminishes, and infrared light bounces off leaves.
> Earth would freeze within a year, with geothermal areas like Iceland becoming the only habitable zones.

**Qwen 3 8B (Ollama)** · ✅ accurate

> The video explores the hypothetical scenario of reducing the sun's temperature by 30%, leading to a 75% drop in its brightness. The sun would shift to emitting more infrared light and less visible light, disrupting plant life that relies on red and blue wavelengths. This would cause plants to die off, triggering a collapse in food chains and ecosystems. Global temperatures would plummet rapidly, freezing oceans and triggering a runaway ice albedo effect, making most of Earth uninhabitable within a year. Only geothermal regions would remain habitable.

## How Does Ketamine Work?

Kurzgesagt – In a Nutshell · [watch](https://www.youtube.com/watch?v=KBfIo9sZbC4) · 212-word transcript

**Claude Sonnet** · ✅ accurate

> Ketamine blocks NMDA receptors that normally calm the brain, which floods it with the excitatory chemical glutamate and quiets the retrosplenial cortex, the region that tracks where you are.
> That produces euphoria and a feeling of weightlessness, but high doses bring confusion, panic and the paralysis users call the K-hole.
> Frequent use builds tolerance, and the drug's passage out through urine can damage the bladder wall so badly that heavy users need it removed.
> Ketamine alone rarely kills, but it disconnects people from their bodies enough that they can drown, fall or choke, and most deaths involve other drugs mixed in.
> In clinical settings it is still one of medicine's safest painkillers, and the danger comes from using it without those safeguards.

**Claude Haiku** · ✅ accurate, but came back as one paragraph

> Ketamine blocks the NMDA receptors that calm the brain, flooding it with glutamate and quieting the retrosplenial cortex, which produces euphoria and weightlessness. At high doses this becomes confusion, panic, and paralysis, and frequent use builds tolerance and can damage the bladder badly enough to require removal. The video's verdict is that ketamine alone rarely kills, but it can cut users off from their bodies so completely that they drown, fall, or choke, and most deaths involve mixing it with other drugs.

**Gemma 3 12B (Ollama)** · ✅ accurate, one paragraph

> Ketamine primarily functions by blocking NMDA receptors, leading to a surge of glutamate. This disruption causes euphoria and disorientation, temporarily silencing the retrosplenial cortex. Repeated use leads to tolerance and bladder damage, potentially requiring surgical intervention. While rarely fatal on its own, ketamine's effects can indirectly cause accidental death.

**Qwen 3 8B (Ollama)** · ⚠️ says glutamate “disrupts normal brain communication”: the video says the opposite

> Ketamine blocks NMDA receptors in the brain, reducing calming signals and flooding the brain with glutamate. This disrupts normal brain communication and triggers euphoria and a sense of detachment. High doses can lead to disorientation, panic, and a trance-like state known as the K-hole. Prolonged use damages the bladder and can require surgical removal in severe cases. While medically safe in controlled settings, ketamine can be deadly when combined with other drugs or used without supervision.
