# DiDE · Ankara Weather Layer

[Ankara map on Render ↗](https://gmt458-final-project-dide-weatherlayer.onrender.com/) · GMT 458 Web GIS · Tuncay Furkan Uymaz · 2220674017

I added a weather layer to DiDE because I wanted to see what the weather was like at the location of a reported event. For example, the sky might be clear in Etimesgut while it’s snowing on Beytepe Campus. If I see a report of ice on the road to campus, I’d also like to know the temperature there and how much snow is falling. I can now see that information alongside the report without switching to another app.

![](images/ss/ankara\_weather\_layer.png)

## Weather layer

I get weather data from Open Meteo for 40 locations across Ankara’s 25 districts. The map estimates conditions between these locations using nearby values. The panel shows the data for the location closest to the center of the map. I used boundary data from HDX/OCHA to keep the layer within Ankara Province.

### Data refresh

Open Meteo provides current weather conditions in 15 minute intervals. When the live weather layer is on and the browser tab is visible, the app normally checks for new data every 5 minutes. In the panel, “Last check” shows when the app retrieved the data, and “Data time” shows the time the data represents.

For example, someone who opens the map at 11:59 might see the 11:45 data. Even if the 12:00 data becomes available a minute later, the app will only pick it up at the next check.

|Time between checks|Next check|If the 12:00 data is available|
|-|-|-|
|15 minutes|12:14|The 11:45 data would stay on screen until 12:14.|
|5 minutes, as used in this project|12:04|The 12:00 data appears at 12:04.|

In this example, checking every 5 minutes lets the user see the new data 10 minutes earlier. Checks within the same 15 minute interval can return the same values.

### Weather legend

The Live weather panel lets users view rain, snow, fog and wind separately. The Legend section explains what each color means. Darker shades of blue indicate heavier precipitation, and darker shades of gray indicate lower visibility.

|Layer|None|Light|Moderate|Heavy|
|-|-|-|-|-|
|Rain · blue|0 mm|0 < x < 1 mm|1–2.6 mm|> 2.6 mm|
|Snow · light blue|0 cm|0 < x < 0.5 cm|0.5–1.3 cm|> 1.3 cm|
|Fog · gray|≥ 1,000 m|750–999 m|350–749 m|< 350 m|

The wind arrows point in the direction the wind is blowing. On the speed scale, turquoise represents 0 m/s and dark purple represents 20 m/s or more. The Demo data option lets users see different levels of precipitation and fog even on a clear day.

### How do users report events?

When visibility drops to 300 meters, the weather layer shades that area dark gray. An event marker appears only when a user submits a report. For example, someone who encounters dense fog on the road can mark the location, select Dense Fog as the event type and submit the report. Other users can then see exactly where someone observed the fog.

I set up eight public event types in the admin panel and chose how long each one stays visible on the map.

|Time on the map|Event types|
|-|-|
|30 minutes|Road closure, hail|
|1 hour|Flooding|
|2 hours|Icy roads, dense fog, heavy snowfall|
|3 hours|High temperatures, clear weather|

### Studies that informed my design

* Rain and event layers  
In [Critical rainfall thresholds for urban pluvial flooding inferred from citizen observations](https://doi.org/10.1016/j.scitotenv.2019.06.355), the researchers compared flood reports from Rotterdam with radar rainfall maps. In DiDE, I placed the rain layer below the event markers. That way, users can still see which underpass a flood report refers to when the rain layer is on.
* Rainfall and flooding  
In [A rainfall threshold-based approach to early warnings in urban data-scarce regions: A case study of pluvial flooding in Alexandria, Egypt](https://doi.org/10.1111/jfr3.12702), the researchers examined rainfall amounts alongside past flood records. In DiDE, even if the map shows heavy rain on a street, a flood report only appears when someone reports that water has accumulated there.
* Legend  
[Map-based ensemble forecasts for maritime operations: An interactive usability assessment with decision scenarios](https://doi.org/10.1175/WCAS-D-23-0076.1) explored how users interpret colors on weather forecast maps. I added a numerical range next to each color in the legend. For example, 600 meters of visibility falls within the range of 350–749 meters, so the map shows it in medium gray.

## Running and deploying the project

I packaged the project with Docker and deployed it on Render with HTTPS enabled. Whenever I push code to GitHub, GitHub Actions runs the tests and builds the Docker image if they pass. Render automatically deploys updates from the connected branch.

To start DiDE and PostGIS together, I run the following command from the project’s root folder with Docker Desktop open.

```powershell
docker compose -f docker-compose.app.yml up --build
```

The app is then available at `http://localhost:3000`.

### Docker, GitHub Actions and Render screenshots

![](images/ss/docker\_compose.png)

![](images/ss/github\_actions\_ci.png)

![](images/ss/render\_auto\_deploy.png)

## JMeter results

I tested the local server with 2, 10, 50 and 100 virtual users. Each user repeated the same four requests 10 times, fetching the home page, the app configuration, the weather layer script and the event list.

|Total requests|Errors|Average response time|95th percentile|Requests per second|
|-:|-:|-:|-:|-:|
|6,480|0|3 ms|6 ms|97.82|

I measured how long the local server took to respond. These results exclude the time it takes to fetch data from Open Meteo and draw the map in the browser.

### JMeter screenshots and files

Test plan · `performance/dide-weather-load.jmx`  
Results · `performance/results/summary.csv` and `performance/results/aggregate.csv`

![](images/ss/jmeter\_summary.png)

![](images/ss/jmeter\_aggregate.png)

## AI usage report

### How did I use AI and what did I learn?

I first used AI to map out the project and break the work into smaller tasks. I then matched each step of my plan to the assignment requirements. As I worked through the steps, I shared my results with AI, including what worked and what went wrong. That way, if I got stuck, it already knew what I had tried and could help me figure out where things had gone wrong and why.

We ended up double checking each other’s work. AI pointed out mistakes in what I was doing, and I checked its suggestions against what I wanted the project to do. When something didn’t work as I expected, I explained what needed to change.

For example, the weather layer was supposed to fetch data for all of Türkiye, but I got an error when I opened the app on Render. I asked AI for help, and we narrowed the coverage to Ankara. When I tested its first solution with my demo data, I noticed that parts of Ankara still had no weather information on the map. I wanted the layer to cover the entire province, so I pointed out the gaps and we adjusted the layer to cover those areas. My last prompt below is a good example of how I gave that feedback.



Examples of prompts I sent to AI  

* “What do we still have left to do for the assignment? Here’s the assignment brief.”
* “We could also limit it to Ankara.”
* “It works, but it doesn’t cover all of Ankara. If we can’t do it for all of Türkiye, let’s at least cover all of Ankara.”

## References

1. Tian, X., ten Veldhuis, M. C., Schleiss, M., Bouwens, C., \& van de Giesen, N. (2019). [Critical rainfall thresholds for urban pluvial flooding inferred from citizen observations](https://doi.org/10.1016/j.scitotenv.2019.06.355). *Science of the Total Environment, 689*, 258–268.
2. Young, A., Bhattacharya, B., \& Zevenbergen, C. (2021). [A rainfall threshold-based approach to early warnings in urban data-scarce regions: A case study of pluvial flooding in Alexandria, Egypt](https://doi.org/10.1111/jfr3.12702). *Journal of Flood Risk Management, 14*(2), e12702.
3. Jeuring, J., Samuelsen, E. M., Lamers, M., Müller, M., Hjøllo, B. Å., \& Bertino, L. (2024). [Map-based ensemble forecasts for maritime operations: An interactive usability assessment with decision scenarios](https://doi.org/10.1175/WCAS-D-23-0076.1). *Weather, Climate, and Society, 16*(1), 235–256.