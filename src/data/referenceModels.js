// Canonical reference models — all pass validateModel() with zero errors.
// Bass and Predator-Prey match benchmark parameters exactly.

export const referenceModels = [
  {
    id: 'ref-sir-epidemic',
    name: 'SIR Epidemic',
    tags: ['health', 's-curve', 'beginner'],
    description: 'Classic SIR (Susceptible-Infected-Recovered) epidemic model on a homogeneous population. Models disease spread through contact between susceptible and infected individuals.',
    notes: `## What this model shows

How an infectious disease spreads through a closed population of 10,100 people and then burns out. Under the default settings the number infected peaks at about **3,070 in week 27**, and by week 100 about 600 people (6%) have never been infected.

## How it works

Three stocks, with people moving one way through them: **Susceptible → Infected → Recovered**.

- **infection_rate** = beta x Susceptible x Infected / total_population: new infections depend on how often infected and susceptible people meet.
- **recovery_rate** = gamma x Infected: each infected person recovers after 1/gamma = 10 weeks on average, and is then immune for good.
- The ratio **beta / gamma** (here 0.3 / 0.1 = 3) is the basic reproduction number: how many people one case infects at the start.

## Feedback loops

- **Contagion (reinforcing):** more infected people means more infections, which means more infected people. This drives the early, near-exponential growth.
- **Depletion (balancing):** every infection removes someone from Susceptible, so there is less fuel for further spread. This is what turns the outbreak over, well before everyone is infected.
- **Recovery (balancing):** the more people are infected, the more recover each week.

## Things to try

- Halve **beta** to 0.15 (reproduction number 1.5): the peak falls to about 700, comes in week 65, and about half the population is never infected. Raise stopTime to see it finish.
- Set **beta** below **gamma** (say 0.09): the reproduction number is under 1 and there is no outbreak at all.
- Double **gamma** to 0.2 instead: the reproduction number is again 1.5 and the peak is the same size (about 700), but it comes sooner, in week 33. The ratio sets how big the outbreak gets; the rates set how fast.`,
    stocks: [
      { id: 'susceptible', name: 'Susceptible', units: 'people', initialEquation: '10000', nonNegative: true, description: 'People who can be infected' },
      { id: 'infected', name: 'Infected', units: 'people', initialEquation: '100', nonNegative: true, description: 'People currently infected' },
      { id: 'recovered', name: 'Recovered', units: 'people', initialEquation: '0', nonNegative: true, description: 'People who have recovered and are immune' },
    ],
    flows: [
      { id: 'infection_rate', name: 'infection_rate', units: 'people/week', equation: 'beta * Susceptible * Infected / total_population', sourceStockId: 'susceptible', destStockId: 'infected', biflow: false },
      { id: 'recovery_rate', name: 'recovery_rate', units: 'people/week', equation: 'gamma * Infected', sourceStockId: 'infected', destStockId: 'recovered', biflow: false },
    ],
    auxiliaries: [
      { id: 'total_population', name: 'total_population', units: 'people', equation: 'Susceptible + Infected + Recovered', description: 'Everyone in the model: the sum of the three stocks. It stays at 10,100 because nobody is born, dies or moves in or out, and the Tests tab checks that it does' },
    ],
    constants: [
      { id: 'beta', name: 'beta', units: '1/week', value: 0.3, min: 0, max: 1, description: 'Transmission rate' },
      { id: 'gamma', name: 'gamma', units: '1/week', value: 0.1, min: 0, max: 1, description: 'Recovery rate' },
    ],
    tableFunctions: [],
    causalLinks: [
      { id: 'cl-sir-total-infection', fromId: 'total_population', toId: 'infection_rate', polarity: '-' },
      { id: 'cl-sir-infected-recovery', fromId: 'infected', toId: 'recovery_rate', polarity: '+' },
    ],
    goals: [
      { id: 'goal-peak', label: 'Peak infected < 5000', metric: 'stock peak', variableId: 'infected', operator: '<', target: 5000 },
    ],
    assumptions: [
      { id: 'as-sir-mixing', name: 'Closed, well-mixed population', text: 'One population of 10,100 people (10,000 susceptible, 100 infected) with no births, deaths or migration, so the total stays constant. Everyone mixes equally, so new infections are proportional to Susceptible x Infected / total population (mass action).' },
      { id: 'as-sir-immunity', name: 'Recovery gives lasting immunity', text: 'Infected people recover at a constant fractional rate (gamma), an average infectious period of 1/gamma = 10 weeks, and recovered people never become susceptible again.' },
      { id: 'as-sir-values', name: 'Illustrative rates', text: 'beta = 0.3 and gamma = 0.1 per week (a basic reproduction number of 3), starting from 100 infected. These are teaching values, not estimates for any real disease; no evidence is attached.' },
    ],
    backingLinks: [
      { id: 'bl-sir-mixing-1', recordType: 'assumption', recordId: 'as-sir-mixing', targetType: 'flow', targetId: 'infection_rate' },
      { id: 'bl-sir-mixing-2', recordType: 'assumption', recordId: 'as-sir-mixing', targetType: 'variable', targetId: 'total_population' },
      { id: 'bl-sir-mixing-3', recordType: 'assumption', recordId: 'as-sir-mixing', targetType: 'stock', targetId: 'susceptible' },
      { id: 'bl-sir-immunity-4', recordType: 'assumption', recordId: 'as-sir-immunity', targetType: 'flow', targetId: 'recovery_rate' },
      { id: 'bl-sir-immunity-5', recordType: 'assumption', recordId: 'as-sir-immunity', targetType: 'stock', targetId: 'recovered' },
      { id: 'bl-sir-values-6', recordType: 'assumption', recordId: 'as-sir-values', targetType: 'variable', targetId: 'beta' },
      { id: 'bl-sir-values-7', recordType: 'assumption', recordId: 'as-sir-values', targetType: 'variable', targetId: 'gamma' },
      { id: 'bl-sir-values-8', recordType: 'assumption', recordId: 'as-sir-values', targetType: 'stock', targetId: 'infected' },
      { id: 'bl-sir-mixing-9', recordType: 'assumption', recordId: 'as-sir-mixing', targetType: 'causal_link', targetId: 'cl-sir-total-infection' },
      { id: 'bl-sir-immunity-10', recordType: 'assumption', recordId: 'as-sir-immunity', targetType: 'causal_link', targetId: 'cl-sir-infected-recovery' },
    ],
    tests: [
      {
        id: 'check-sir-total',
        kind: 'balance',
        label: 'Total population stays at 10,100',
        left: { variableId: 'total_population' },
        right: { value: 10100 },
        tolerance: 0.5,
        toleranceMode: 'absolute',
        at: 'every',
      },
    ],
    graph: {
      nodes: {
        susceptible: { x: 100, y: 330 },
        infection_rate: { x: 340, y: 328 },
        infected: { x: 528, y: 330 },
        recovery_rate: { x: 768, y: 328 },
        recovered: { x: 956, y: 330 },
        total_population: { x: 556, y: 110 },
      },
      edges: [],
    },
    experimentDefaults: { stopTime: 100, dt: 0.1, timeUnit: 'weeks', integrationMethod: 'rk4', warmupPeriod: 0, seed: null, stochasticTerms: false, outputVariables: ['susceptible', 'infected', 'recovered'] },
  },

  {
    id: 'ref-bass-diffusion',
    name: 'Bass Diffusion',
    tags: ['marketing', 's-curve', 'beginner'],
    description: 'Bass (1969) model of new product adoption. Captures both innovation (mass media and advertising) and imitation (word of mouth) adoption processes, producing the classic S-curve adoption pattern.',
    notes: `## What this model shows

How a new product spreads through a market of 10,000 people, producing the classic S-shaped adoption curve. Under the default settings adoption peaks at about **1,100 people a period around period 6**, and almost everyone (99.6%) has adopted by period 20.

## How it works

Two stocks: **non_adopters** (people who could still adopt) and **adopters**, linked by one flow.

- **adoptionRate** = (p + q x adopters / MSize) x non_adopters.
- **p** (0.03) is external influence, such as advertising: a fixed share of the remaining market adopts each period, whoever else has.
- **q** (0.38) is imitation, or word of mouth: its pull grows with the share of the market that has already adopted.

Nobody abandons the product, so adopters only ever rise.

## Feedback loops

- **Word of mouth (reinforcing):** more adopters means more adoption, which means more adopters. This is the steep middle of the S.
- **Market saturation (balancing):** each adoption removes a potential adopter, so adoption slows as the market runs out. This is the flattening top of the S.

The peak comes when the two loops trade places in strength.

## Things to try

- Set **q** to 0: with no word of mouth there is no S-curve, just a steady decline in adoptions, and only about 59% have adopted by period 30.
- Cut **p** to 0.003: the launch is slow, but word of mouth still takes over; the peak is delayed to about period 13.
- Raise **q** to 0.8: the take-off is sharper and the peak comes at about period 4.
- Change **MSize**: the curve scales but its timing does not.`,
    stocks: [
      { id: 'adopters', name: 'adopters', units: 'people', initialEquation: '0', nonNegative: true, description: 'Cumulative adopters' },
      { id: 'non_adopters', name: 'non_adopters', units: 'people', initialEquation: 'MSize', nonNegative: true, description: 'Potential adopters remaining; the whole market (MSize) at the start' },
    ],
    flows: [
      { id: 'adoptionRate', name: 'adoptionRate', units: 'people/period', equation: '(p + q * adopters / MSize) * non_adopters', sourceStockId: 'non_adopters', destStockId: 'adopters', biflow: false },
    ],
    auxiliaries: [],
    constants: [
      { id: 'p', name: 'p', units: '1/period', value: 0.03, min: 0, max: 0.1, description: 'Innovation coefficient' },
      { id: 'q', name: 'q', units: '1/period', value: 0.38, min: 0, max: 1, description: 'Imitation coefficient' },
      { id: 'MSize', name: 'MSize', units: 'people', value: 10000, min: 1000, max: 100000, description: 'Total market size' },
    ],
    tableFunctions: [], causalLinks: [], goals: [
      { id: 'goal-sat', label: 'Saturation ≥95% by the end (period 30)', metric: 'stock final value', variableId: 'adopters', operator: '>=', target: 9500 },
    ],
    assumptions: [
      { id: 'as-bass-structure', name: 'Bass adoption structure', text: 'Each remaining potential adopter adopts at a rate p (external influence, such as advertising) plus q times the share of the market that has already adopted (imitation), as in Bass (1969). Adoption happens once: no one abandons the product, and the market size is fixed.' },
      { id: 'as-bass-values', name: 'Benchmark parameter values', text: 'p = 0.03 and q = 0.38 per period, in a market of 10,000 people with no adopters at the start. These are the parameters the engine\'s Bass benchmark (BM-7) is checked against, not estimates for a real product; no evidence is attached.' },
    ],
    backingLinks: [
      { id: 'bl-bass-structure-1', recordType: 'assumption', recordId: 'as-bass-structure', targetType: 'flow', targetId: 'adoptionRate' },
      { id: 'bl-bass-structure-2', recordType: 'assumption', recordId: 'as-bass-structure', targetType: 'stock', targetId: 'adopters' },
      { id: 'bl-bass-structure-3', recordType: 'assumption', recordId: 'as-bass-structure', targetType: 'stock', targetId: 'non_adopters' },
      { id: 'bl-bass-values-4', recordType: 'assumption', recordId: 'as-bass-values', targetType: 'variable', targetId: 'p' },
      { id: 'bl-bass-values-5', recordType: 'assumption', recordId: 'as-bass-values', targetType: 'variable', targetId: 'q' },
      { id: 'bl-bass-values-6', recordType: 'assumption', recordId: 'as-bass-values', targetType: 'variable', targetId: 'MSize' },
    ],
    graph: { nodes: {}, edges: [] },
    experimentDefaults: { stopTime: 30, dt: 0.1, integrationMethod: 'rk4', warmupPeriod: 0, seed: null, stochasticTerms: false, outputVariables: ['adopters', 'non_adopters', 'adoptionRate'] },
  },

  {
    id: 'ref-fit-to-data-walkthrough',
    name: 'Fit to Data Walkthrough: Meal-Kit Adoption',
    tags: ['marketing', 's-curve', 'calibration', 'tutorial'],
    description: 'A worked example of Run → Fit to data. A new meal-kit service launches in a region of 50,000 households; the model (Bass diffusion) has 12 quarterly sales figures attached as evidence, but its two adoption rates start deliberately wrong. Follow the notes to see the fit, let calibration find better rates, and check the result.',
    notes: `## What this example is for

It walks through **Run → Fit to data** from start to finish: comparing a model with real data, searching for better values, and checking the result. It takes about five minutes.

**The situation.** A meal-kit service launched in a region of **50,000 households**. Sales records give the number of customers every three months for three years. The model explains growth with two rates:

- **advertising_effect**: the share of remaining households who sign up each month because of advertising, independent of anyone else.
- **word_of_mouth**: how strongly existing customers bring in new ones.

Both start as rough guesses (0.015 and 0.1), and they are wrong. The market size is known, so it stays fixed.

**How the model works.** It is a Bass diffusion model with one flow, **adoption** = (advertising_effect + word_of_mouth x customers / market_size) x potential_customers, moving households from **potential_customers** to **customers**. Two feedback loops shape the curve: word of mouth is **reinforcing** (more customers bring in more customers, giving the steep middle of the S), and running out of potential customers is **balancing** (each sign-up leaves fewer households to sign up, flattening the top). Nobody cancels, so customers only rise.

The sales figures live in **Design → Details → Evidence** ("Quarterly sales records"), attached to **customers**. That attachment is what Fit to data compares against.

## Step 1: Run the model

Open **Run** and press **Run**. The customer curve rises, but too early and too gently.

## Step 2: See how far off it is

Open **Run → Fit to data**. The verdict reads something like *"the model is typically 52% away from the data — not a good fit yet"*. The **Data vs model** chart shows why: the model gains customers too fast at first and too slowly later, so it misses the data's steep S-shaped take-off.

Click **Show the numbers** if you want RMSE, MAE, MAPE and R².

## Step 3: Let the model find better rates

Scroll down to **Improve the fit** and tick **advertising_effect** and **word_of_mouth**. Their search ranges are already set: 0–0.05 and 0–1. Leave **market_size** unticked, because it is known.

Press **Find better values**. Loop re-runs the model a few hundred times with different rates and keeps the pair that matches the sales figures best.

You should get **advertising_effect ≈ 0.0040** and **word_of_mouth ≈ 0.20**, with the typical gap falling from about **52% to about 2%**.

## Step 4: Apply and check

Press **Apply these values to the model**, then **Re-run and check the fit**. The verdict now reads *"typically 2% away from the data — a close fit"*, and the model line sits on the data points.

## What to take from it

- **A good fit is not proof.** It shows these rates are consistent with this data. Before relying on them, check they are believable: is 0.4% of households a month signing up from advertising alone plausible?
- **Only fit what you don't know.** Fixing market_size from outside knowledge keeps the search honest. Fitting everything at once can find odd combinations that match the data for the wrong reasons.
- **The data only covers what happened.** The fitted model is most trustworthy inside the range it was fitted to: three years, one region.
- **To try it again**, set the two rates back to 0.015 and 0.1 in Details, or change them to anything you like, and repeat steps 1–4.

*The sales figures are illustrative, generated from known rates plus a little noise, so you can see calibration recover them.*`,
    stocks: [
      { id: 'potential_customers', name: 'potential_customers', units: 'households', initialEquation: 'market_size', nonNegative: true, description: 'Households in the region that have not signed up yet' },
      { id: 'customers', name: 'customers', units: 'households', initialEquation: '0', nonNegative: true, description: 'Households that have signed up (compared with the sales records)' },
    ],
    flows: [
      { id: 'adoption', name: 'adoption', units: 'households/month', equation: '(advertising_effect + word_of_mouth * customers / market_size) * potential_customers', sourceStockId: 'potential_customers', destStockId: 'customers', biflow: false, description: 'New sign-ups each month: from advertising, plus word of mouth from existing customers' },
    ],
    auxiliaries: [],
    constants: [
      { id: 'advertising_effect', name: 'advertising_effect', units: '1/month', value: 0.015, min: 0, max: 0.05, description: 'Share of remaining households signing up each month because of advertising (deliberately a rough guess — calibrate me)' },
      { id: 'word_of_mouth', name: 'word_of_mouth', units: '1/month', value: 0.1, min: 0, max: 1, description: 'Strength of word of mouth from existing customers (deliberately a rough guess — calibrate me)' },
      { id: 'market_size', name: 'market_size', units: 'households', value: 50000, description: 'Households in the launch region (known — not calibrated)' },
    ],
    tableFunctions: [], causalLinks: [], goals: [],
    evidence: [
      {
        id: 'ev-quarterly-sales', type: 'data', description: 'Quarterly sales records: customers at the end of each quarter',
        source: 'Illustrative data for this walkthrough', strength: 0.8,
        dataPoints: [
          { time: 3, value: 850 }, { time: 6, value: 2180 }, { time: 9, value: 4800 }, { time: 12, value: 8410 },
          { time: 15, value: 14460 }, { time: 18, value: 20920 }, { time: 21, value: 29770 }, { time: 24, value: 35580 },
          { time: 27, value: 41820 }, { time: 30, value: 44050 }, { time: 33, value: 47700 }, { time: 36, value: 48020 },
        ],
      },
    ],
    assumptions: [
      { id: 'as-fit-structure', name: 'Bass diffusion, no cancellations', text: 'Households sign up from advertising, plus word of mouth in proportion to the share of the region already signed up. Once signed up they stay customers: the model has no cancellations.' },
      { id: 'as-fit-market-size', name: 'Market size is known', text: 'The launch region has 50,000 households, treated as known and held fixed during calibration. The model states this as known; no source record is attached.' },
      { id: 'as-fit-starting-guesses', name: 'Adoption rates start as rough guesses', text: 'advertising_effect = 0.015 and word_of_mouth = 0.1 per month are deliberately rough starting guesses for the walkthrough to calibrate against the quarterly sales records. Expect them to be wrong until calibrated.', contested: true },
    ],
    backingLinks: [
      { id: 'bl-quarterly-sales', recordType: 'evidence', recordId: 'ev-quarterly-sales', targetType: 'stock', targetId: 'customers' },
      { id: 'bl-fit-structure-1', recordType: 'assumption', recordId: 'as-fit-structure', targetType: 'flow', targetId: 'adoption' },
      { id: 'bl-fit-structure-2', recordType: 'assumption', recordId: 'as-fit-structure', targetType: 'stock', targetId: 'potential_customers' },
      { id: 'bl-fit-market-size-3', recordType: 'assumption', recordId: 'as-fit-market-size', targetType: 'variable', targetId: 'market_size' },
      { id: 'bl-fit-starting-guesses-4', recordType: 'assumption', recordId: 'as-fit-starting-guesses', targetType: 'variable', targetId: 'advertising_effect' },
      { id: 'bl-fit-starting-guesses-5', recordType: 'assumption', recordId: 'as-fit-starting-guesses', targetType: 'variable', targetId: 'word_of_mouth' },
    ],
    referenceModes: [],
    graph: { nodes: {}, edges: [] },
    experimentDefaults: { stopTime: 36, dt: 0.25, timeUnit: 'months', integrationMethod: 'rk4', warmupPeriod: 0, seed: null, stochasticTerms: false, outputVariables: ['customers', 'potential_customers', 'adoption'] },
  },

  {
    id: 'ref-spreadsheet-import-walkthrough',
    name: 'Spreadsheet Import Walkthrough: Streaming Subscribers',
    tags: ['marketing', 'calibration', 'tutorial', 'data'],
    description: 'A worked example of bringing an Excel workbook into Loop. A streaming service has two years of monthly figures (subscribers and cancellations) in a spreadsheet. The model already holds them as evidence; follow the notes to download the sample workbook, import it again with its dates, then fit and calibrate the model to it. The imported series are also read inside the model with DATA(), to show the gap between model and data as it runs.',
    notes: `## What this example is for

It shows how to get numbers out of a spreadsheet and in front of the model: **upload an Excel file (or a CSV), choose the sheet and columns, and let Loop turn the dates into model time**. After that the numbers work like any other data in Loop: Fit to data, Calibrate and the chart overlays all read them. It takes about ten minutes.

**The situation.** A streaming service launched in a region of **40,000 households** and started with about 800 subscribers. For 24 months you have a workbook with a **Month** column, a **Subscribers** column and a **Cancellations** column. The model explains growth with three rates that start as rough guesses:

- **advertising_effect**: the share of non-subscribers who sign up each month because of advertising alone.
- **word_of_mouth**: how strongly existing subscribers bring in new ones.
- **churn_rate**: the share of subscribers who cancel each month.

**How the model works.** Two stocks, **potential_subscribers** and **subscribers**, with **sign_ups** moving households one way and **cancellations** moving them back. Word of mouth is a **reinforcing** loop (more subscribers bring in more subscribers); running out of potential subscribers is **balancing**; and cancellations are a second **balancing** loop (more subscribers means more cancellations). Because people who cancel go back into the pool and can sign up again, there is also a reinforcing **recycling** loop through all four elements.

The model is in calendar mode: it starts on **1 January 2024** and its time unit is **months**. That is what lets dates in a spreadsheet land in the right place.

## Step 1: Get the sample workbook

The workbook is **streaming-subscribers.xlsx**, at **/samples/streaming-subscribers.xlsx** on this site (or in the repository under public/samples). It has two sheets: **Read me** (a note, no data) and **Monthly data** (the three columns). The figures are illustrative.

## Step 2: Look at the data the model already holds

Open **Design → Details → Evidence**. There are two data records: **Monthly subscribers** (attached to the **subscribers** stock) and **Monthly cancellations** (attached to the **cancellations** flow). Each is a table of time and value. The time is in months from 1 January 2024: the first of each month is 0, about 1.02, about 1.97 and so on, because months are not all the same length.

## Step 3: Import it yourself

Pick a data record and press **Import CSV / Excel**, then choose **streaming-subscribers.xlsx**. Loop reads the workbook in your browser (nothing is uploaded) and shows:

- a **sheet picker**: it opens on **Monthly data**, the first sheet with a table in it, not on Read me;
- a **time column** and a **value column**, already chosen for you: Month is recognised as dates and Subscribers as the first numbers;
- a preview, and a count of the points it will import.

Press **Import**. The points are replaced by the dated figures, converted to months since the model's start date. Choose **Cancellations** as the value column to load the second record the same way. A CSV works the same way, with any of these date styles: 2024-03-01, 01/03/2024 (day first), 1 Mar 2024 or Mar 2024.

Dates need the model's **Start date** and **Time unit** (Run settings). If they are missing Loop says so, rather than guessing. Dates before the start date are left out and counted.

## Step 4: Run it and see the gap

Open **Run** and press **Run**, then open **Run → Fit to data**. The guesses are wrong, so the verdict reads something like *"the model is typically 46% away from the data"*, and the **Data vs model** chart shows the model drifting below the subscribers and cancellations records.

## Step 5: Calibrate

In **Improve the fit** tick **advertising_effect**, **word_of_mouth** and **churn_rate** (their search ranges are set; market_size is known and stays fixed) and press **Find better values**. You should get advertising_effect ≈ 0.0042, word_of_mouth ≈ 0.20 and churn_rate ≈ 0.030, with the typical gap falling from about 46% to about 1.5%. Apply them and re-run: the model line sits on both records.

## Step 6: Read the data inside the model with DATA()

The two records are also **data series**. Open one in **Design → Details → Evidence** and look under **Use in equations**: the first is named **monthly_subscribers** (unit households, joined with a line between points), the second **monthly_cancellations**, and both say where they came from (**Imported from streaming-subscribers.xlsx, sheet Monthly data**, with the date and a fingerprint of the numbers) and that the **data runs to** 1 December 2025. If you set **Updated** to monthly, Loop warns once that date has passed with no newer import.

Any equation can read a series by name with **DATA(series)**. Here two auxiliaries do:

- **subscriber_gap** = subscribers - DATA(monthly_subscribers)
- **cancellation_gap** = cancellations - DATA(monthly_cancellations)

Run the model and chart them: they are the model's miss, month by month, drawn by the model itself, and they shrink toward zero after you calibrate in step 5. Three things to notice:

- **The number lives once.** It is in the evidence record, with its source. The equation names it; it does not retype it.
- **Data adds no loop.** DATA is an input from outside the model, so the gap variables create no feedback and no causal arrow from the data.
- **Outside the data.** DATA(series, formula) uses the formula where the data runs out, for example DATA(monthly_cancellations, churn_rate * subscribers) would follow the data to December 2025 and the model after it. Without the second argument the last value is held, and Loop warns when a run goes past the end of the data.

To refresh: import next month's workbook into the same record. The series keeps its name, the **data to** date moves on, and every run records which data it ran on.

## What to take from it

- **Dates become model time by the same rule the chart axis uses**, so a point dated 1 October 2025 sits where the chart labels October 2025.
- **A good fit is not proof.** Two years of one region fits these rates; it does not show they are right for another market.
- **Fitting two records at once helps.** Cancellations alone pin down churn_rate, which stops the model trading it off against word of mouth.
- **Try your own sheet.** Put dates in one column and a measure in another, and import it into any data record. Give the record a series name and an equation can read it with DATA().

*The figures are illustrative: simulated from known rates plus a little noise, so calibration can recover them.*`,
    stocks: [
      { id: 'potential_subscribers', name: 'potential_subscribers', units: 'households', initialEquation: 'market_size - initial_subscribers', nonNegative: true, description: 'Households in the region that are not subscribed' },
      { id: 'subscribers', name: 'subscribers', units: 'households', initialEquation: 'initial_subscribers', nonNegative: true, description: 'Households subscribed (compared with the monthly subscriber figures)' },
    ],
    flows: [
      { id: 'sign_ups', name: 'sign_ups', units: 'households/month', equation: '(advertising_effect + word_of_mouth * subscribers / market_size) * potential_subscribers', sourceStockId: 'potential_subscribers', destStockId: 'subscribers', biflow: false, description: 'New subscribers each month: from advertising, plus word of mouth from existing subscribers' },
      { id: 'cancellations', name: 'cancellations', units: 'households/month', equation: 'churn_rate * subscribers', sourceStockId: 'subscribers', destStockId: 'potential_subscribers', biflow: false, description: 'Subscribers who cancel each month (compared with the monthly cancellation figures)' },
    ],
    auxiliaries: [
      { id: 'subscriber_gap', name: 'subscriber_gap', units: 'households', equation: 'subscribers - DATA(monthly_subscribers)', description: 'Model subscribers minus the imported monthly subscriber series, read with DATA(). Positive means the model is above the data. It only measures: nothing in the model reads it.' },
      { id: 'cancellation_gap', name: 'cancellation_gap', units: 'households/month', equation: 'cancellations - DATA(monthly_cancellations)', description: 'Model cancellations minus the imported monthly cancellation series, read with DATA(). Positive means the model is above the data.' },
    ],
    constants: [
      { id: 'advertising_effect', name: 'advertising_effect', units: '1/month', value: 0.012, min: 0, max: 0.03, description: 'Share of non-subscribers signing up each month because of advertising (a rough guess: calibrate me)' },
      { id: 'word_of_mouth', name: 'word_of_mouth', units: '1/month', value: 0.1, min: 0, max: 0.6, description: 'Strength of word of mouth from existing subscribers (a rough guess: calibrate me)' },
      { id: 'churn_rate', name: 'churn_rate', units: '1/month', value: 0.06, min: 0, max: 0.1, description: 'Share of subscribers who cancel each month (a rough guess: calibrate me)' },
      { id: 'market_size', name: 'market_size', units: 'households', value: 40000, description: 'Households in the launch region (known, not calibrated)' },
      { id: 'initial_subscribers', name: 'initial_subscribers', units: 'households', value: 800, description: 'Households subscribed on 1 January 2024 (known, from the first row of the data)' },
    ],
    tableFunctions: [], causalLinks: [], goals: [],
    evidence: [
      {
        id: 'ev-monthly-subscribers', type: 'data', description: 'Monthly subscribers: households subscribed on the first of each month, January 2024 to December 2025',
        source: 'Sample workbook streaming-subscribers.xlsx, sheet "Monthly data", column "Subscribers" (illustrative data)', strength: 0.8,
        name: 'Monthly subscribers', seriesName: 'monthly_subscribers', unit: 'households', between: 'linear', asOf: '2025-12-01',
        import: { id: 'imp_2026_12_19_sub1', from: 'xlsx', fileName: 'streaming-subscribers.xlsx', sheet: 'Monthly data', column: 'Subscribers', rows: 24, importedAt: '2026-12-19T00:00:00.000Z', digest: 'sha256:288d29a681f9cb23408dbb98ff9363103738d1264d77ae792f5909b89c14345a' },
        dataPoints: [
          { time: 0, value: 784 }, { time: 1.019, value: 1104 }, { time: 1.971, value: 1493 }, { time: 2.99, value: 1892 },
          { time: 3.975, value: 2423 }, { time: 4.994, value: 2989 }, { time: 5.98, value: 3664 }, { time: 6.998, value: 4337 },
          { time: 8.017, value: 5238 }, { time: 9.002, value: 6181 }, { time: 10.021, value: 7299 }, { time: 11.006, value: 8197 },
          { time: 12.025, value: 9728 }, { time: 13.043, value: 10963 }, { time: 13.963, value: 12515 }, { time: 14.982, value: 13716 },
          { time: 15.968, value: 15508 }, { time: 16.986, value: 16603 }, { time: 17.972, value: 18316 }, { time: 18.99, value: 20222 },
          { time: 20.009, value: 21526 }, { time: 20.994, value: 22319 }, { time: 22.013, value: 24086 }, { time: 22.998, value: 25162 },
        ],
      },
      {
        id: 'ev-monthly-cancellations', type: 'data', description: 'Monthly cancellations: households cancelling in the month, January 2024 to December 2025',
        source: 'Sample workbook streaming-subscribers.xlsx, sheet "Monthly data", column "Cancellations" (illustrative data)', strength: 0.6,
        name: 'Monthly cancellations', seriesName: 'monthly_cancellations', unit: 'households/month', between: 'linear', asOf: '2025-12-01',
        import: { id: 'imp_2026_12_19_can1', from: 'xlsx', fileName: 'streaming-subscribers.xlsx', sheet: 'Monthly data', column: 'Cancellations', rows: 24, importedAt: '2026-12-19T00:00:00.000Z', digest: 'sha256:ccf37d3c99dfe0f864ec2b5284f83ea495998985b8d32ec775d1117a840e47fa' },
        dataPoints: [
          { time: 0, value: 25 }, { time: 1.019, value: 32 }, { time: 1.971, value: 45 }, { time: 2.99, value: 59 },
          { time: 3.975, value: 72 }, { time: 4.994, value: 90 }, { time: 5.98, value: 106 }, { time: 6.998, value: 133 },
          { time: 8.017, value: 149 }, { time: 9.002, value: 183 }, { time: 10.021, value: 222 }, { time: 11.006, value: 250 },
          { time: 12.025, value: 292 }, { time: 13.043, value: 330 }, { time: 13.963, value: 384 }, { time: 14.982, value: 407 },
          { time: 15.968, value: 451 }, { time: 16.986, value: 495 }, { time: 17.972, value: 540 }, { time: 18.99, value: 600 },
          { time: 20.009, value: 664 }, { time: 20.994, value: 666 }, { time: 22.013, value: 721 }, { time: 22.998, value: 734 },
        ],
      },
    ],
    assumptions: [
      { id: 'as-ss-structure', name: 'Bass diffusion with cancellations', text: 'Households sign up from advertising, plus word of mouth in proportion to the share of the region already subscribed. Subscribers cancel at a constant fraction each month and then rejoin the pool of potential subscribers.' },
      { id: 'as-ss-market-size', name: 'Market size is known', text: 'The launch region has 40,000 households, treated as known and held fixed during calibration. The model states this as known; no source record is attached.' },
      { id: 'as-ss-starting-guesses', name: 'Rates start as rough guesses', text: 'advertising_effect = 0.012, word_of_mouth = 0.1 and churn_rate = 0.06 per month are deliberately rough starting guesses for the walkthrough to calibrate against the two monthly records. Expect them to be wrong until calibrated.', contested: true },
    ],
    backingLinks: [
      { id: 'bl-ss-subscribers', recordType: 'evidence', recordId: 'ev-monthly-subscribers', targetType: 'stock', targetId: 'subscribers' },
      { id: 'bl-ss-cancellations', recordType: 'evidence', recordId: 'ev-monthly-cancellations', targetType: 'flow', targetId: 'cancellations' },
      { id: 'bl-ss-data-sub', recordType: 'evidence', recordId: 'ev-monthly-subscribers', targetType: 'variable', targetId: 'subscriber_gap' },
      { id: 'bl-ss-data-can', recordType: 'evidence', recordId: 'ev-monthly-cancellations', targetType: 'variable', targetId: 'cancellation_gap' },
      { id: 'bl-ss-structure-1', recordType: 'assumption', recordId: 'as-ss-structure', targetType: 'flow', targetId: 'sign_ups' },
      { id: 'bl-ss-structure-2', recordType: 'assumption', recordId: 'as-ss-structure', targetType: 'flow', targetId: 'cancellations' },
      { id: 'bl-ss-structure-7', recordType: 'assumption', recordId: 'as-ss-structure', targetType: 'causal_link', targetId: '__pipe__sign_ups__in' },
      { id: 'bl-ss-structure-8', recordType: 'assumption', recordId: 'as-ss-structure', targetType: 'causal_link', targetId: '__pipe__cancellations__in' },
      { id: 'bl-ss-market-size-3', recordType: 'assumption', recordId: 'as-ss-market-size', targetType: 'variable', targetId: 'market_size' },
      { id: 'bl-ss-starting-guesses-4', recordType: 'assumption', recordId: 'as-ss-starting-guesses', targetType: 'variable', targetId: 'advertising_effect' },
      { id: 'bl-ss-starting-guesses-5', recordType: 'assumption', recordId: 'as-ss-starting-guesses', targetType: 'variable', targetId: 'word_of_mouth' },
      { id: 'bl-ss-starting-guesses-6', recordType: 'assumption', recordId: 'as-ss-starting-guesses', targetType: 'variable', targetId: 'churn_rate' },
    ],
    referenceModes: [],
    graph: { nodes: {}, edges: [] },
    experimentDefaults: { stopTime: 23, dt: 0.25, timeUnit: 'months', startDate: '2024-01-01', integrationMethod: 'rk4', warmupPeriod: 0, seed: null, stochasticTerms: false, outputVariables: ['subscribers', 'potential_subscribers', 'sign_ups', 'cancellations', 'subscriber_gap', 'cancellation_gap'] },
  },

  {
    id: 'ref-predator-prey',
    name: 'Predator-Prey (Lotka-Volterra)',
    tags: ['ecology', 'oscillation', 'beginner'],
    description: 'Classic Lotka-Volterra predator-prey dynamics. Demonstrates how interacting populations produce sustained oscillations — a reinforcing loop (prey growth) and a balancing loop (predation).',
    notes: `## What this model shows

How two interacting populations, prey and their predators, cycle up and down without ever settling. Under the default settings the populations repeat a cycle about every **8 time units**: prey swing between about 0.6 and 105, and predators between about 0.1 and 68, with each predator peak arriving just after a prey peak.

## How it works

Two stocks, **prey** and **predator**, each with an inflow and an outflow (the Lotka-Volterra equations).

- **preyGrowth** = alpha x prey: without predators, prey grow exponentially. There is no carrying capacity.
- **predation** = beta x prey x predator: prey are eaten in proportion to how often the two meet.
- **predatorGrowth** = delta x prey x predator: predators breed in proportion to how much they eat.
- **predatorDeath** = gamma x predator: predators die at a constant rate.

The populations balance at **prey = gamma / delta = 20** and **predators = alpha / beta = 10**. Starting anywhere else, they orbit that point.

## Feedback loops

- **Prey growth (reinforcing):** more prey breed more prey.
- **Predation (balancing):** more prey feed more predators, and more predators eat more prey. This loop runs through both stocks, and the delay as each catches up with the other produces the cycle.
- **Predator death (balancing):** more predators means more predator deaths.

## Things to try

- Start at **20 prey and 10 predators**: nothing moves, because that is the balance point.
- Start at **25 prey and 10 predators**: small, gentle cycles about every 5 time units. The size of the swing depends only on how far from the balance point you start; nothing in the model damps it.
- Raise **gamma** or lower **delta** to move the balance point and change the cycle.`,
    stocks: [
      { id: 'prey', name: 'prey', units: 'animals', initialEquation: '100', nonNegative: true, description: 'Prey population' },
      { id: 'predator', name: 'predator', units: 'animals', initialEquation: '20', nonNegative: true, description: 'Predator population' },
    ],
    flows: [
      { id: 'preyGrowth', name: 'preyGrowth', units: 'animals/time', equation: 'alpha * prey', sourceStockId: null, destStockId: 'prey', biflow: false },
      { id: 'predation', name: 'predation', units: 'animals/time', equation: 'beta * prey * predator', sourceStockId: 'prey', destStockId: null, biflow: false },
      { id: 'predatorGrowth', name: 'predatorGrowth', units: 'animals/time', equation: 'delta * prey * predator', sourceStockId: null, destStockId: 'predator', biflow: false },
      { id: 'predatorDeath', name: 'predatorDeath', units: 'animals/time', equation: 'gamma * predator', sourceStockId: 'predator', destStockId: null, biflow: false },
    ],
    auxiliaries: [],
    constants: [
      { id: 'alpha', name: 'alpha', units: '1/time', value: 1.0 },
      { id: 'beta', name: 'beta', units: '1/(animals*time)', value: 0.1 },
      { id: 'delta', name: 'delta', units: '1/(animals*time)', value: 0.075 },
      { id: 'gamma', name: 'gamma', units: '1/time', value: 1.5 },
    ],
    tableFunctions: [], causalLinks: [], goals: [],
    assumptions: [
      { id: 'as-lv-structure', name: 'Lotka-Volterra interactions', text: 'Without predators, prey grow exponentially (there is no carrying capacity). Predation and predator births are both proportional to prey x predator (encounters at random), and predators die at a constant fractional rate.' },
      { id: 'as-lv-values', name: 'Benchmark parameter values', text: 'alpha = 1.0, beta = 0.1, delta = 0.075 and gamma = 1.5, starting from 100 prey and 20 predators, in abstract time units. These are the parameters of the engine\'s predator-prey benchmark (BM-6), not fitted to a real population; no evidence is attached.' },
    ],
    backingLinks: [
      { id: 'bl-lv-structure-1', recordType: 'assumption', recordId: 'as-lv-structure', targetType: 'flow', targetId: 'preyGrowth' },
      { id: 'bl-lv-structure-2', recordType: 'assumption', recordId: 'as-lv-structure', targetType: 'flow', targetId: 'predation' },
      { id: 'bl-lv-structure-3', recordType: 'assumption', recordId: 'as-lv-structure', targetType: 'flow', targetId: 'predatorGrowth' },
      { id: 'bl-lv-structure-4', recordType: 'assumption', recordId: 'as-lv-structure', targetType: 'flow', targetId: 'predatorDeath' },
      { id: 'bl-lv-values-5', recordType: 'assumption', recordId: 'as-lv-values', targetType: 'variable', targetId: 'alpha' },
      { id: 'bl-lv-values-6', recordType: 'assumption', recordId: 'as-lv-values', targetType: 'variable', targetId: 'beta' },
      { id: 'bl-lv-values-7', recordType: 'assumption', recordId: 'as-lv-values', targetType: 'variable', targetId: 'delta' },
      { id: 'bl-lv-values-8', recordType: 'assumption', recordId: 'as-lv-values', targetType: 'variable', targetId: 'gamma' },
      { id: 'bl-lv-values-9', recordType: 'assumption', recordId: 'as-lv-values', targetType: 'stock', targetId: 'prey' },
      { id: 'bl-lv-values-10', recordType: 'assumption', recordId: 'as-lv-values', targetType: 'stock', targetId: 'predator' },
    ],
    graph: { nodes: {}, edges: [] },
    experimentDefaults: { stopTime: 50, dt: 0.025, integrationMethod: 'rk4', warmupPeriod: 0, seed: null, stochasticTerms: false, outputVariables: ['prey', 'predator'] },
  },

  {
    id: 'ref-inventory-oscillation',
    name: 'Inventory Oscillation (Stock Management)',
    tags: ['supply chain', 'oscillation', 'delays'],
    description: 'One stage of a supply chain managing its stock. Customer demand steps up; the stage forecasts demand, orders enough to cover it and to close any gap in inventory and in the supply line, and orders take 8 weeks to arrive. Because the ordering rule pays too little attention to what is already on order, inventory dips well below target, overshoots it, and settles only slowly (the oscillation behind the Beer Game).',
    notes: `## What this model shows

How a supply-chain stage that manages its stock sensibly can still swing. Demand steps up from 10 to 15 units a week at week 10. Inventory, held at its 100-unit target, **falls to about 73 at week 20**, **overshoots to about 103 at week 46**, dips back to about 99.6 near week 72, and takes until roughly week 100 to settle. Orders peak at about 19 units a week while demand only rose to 15, an amplification of the real change (the start of the bullwhip effect).

## How it works

Two stocks, **inventory** and **supply_line** (units ordered but not yet received), joined by a delivery delay.

- **customer_demand** steps up once. **expected_demand** = SMOOTH(customer_demand, 4 weeks), so the forecast lags.
- **shipments** = the smaller of customer_demand and inventory / 1 week: customers are served from stock.
- **orders** = expected_demand + **gap_correction**, never negative. The correction closes the **inventory_gap** (target minus stock) and **supply_line_gap** (what should be on order minus what is) over **adjustment_time** (6 weeks).
- **receipts** = supply_line / delivery_delay: a first-order delay averaging 8 weeks.

## Feedback loops

- **Inventory correction (balancing):** low inventory raises orders, which arrive 8 weeks later and refill it.
- **Supply line fill (balancing):** the more is on order, the faster deliveries arrive, until the supply line settles at expected demand x delivery delay (120 units here).
- **Supply line correction (balancing):** a small supply-line gap lowers orders, but only by **supply_line_weight** (0.2), so the rule counts only a fifth of what is already on its way.
- **Shipping (balancing):** when stock is short, the more is on hand the faster it can ship, which draws it down. It only bites when inventory / 1 week is below demand.

**Why it swings.** The rule keeps ordering more while inventory is low, forgetting most of what is already in transit. When those deliveries land together, inventory overshoots; the same rule then cuts orders hard, and the cycle repeats with shrinking size.

## Things to try

- Set **supply_line_weight** to 1: the stage counts everything on order, inventory dips to about 76 and recovers with no overshoot.
- Set **supply_line_weight** to 0: it ignores the supply line completely, and the swing grows (dip to about 72, overshoot to about 106, still moving at week 117).
- Cut **adjustment_time** to 3 weeks: more aggressive correction gives a shallower dip (about 79) and a smaller overshoot (about 103).
- Cut **delivery_delay** to 4 weeks: the dip is about 80 and the overshoot nearly disappears (about 101): short delays matter most.
- Double the step with **demand_step** = 10: the dip is deeper (about 46), the overshoot about 106.`,
    stocks: [
      { id: 'inventory', name: 'inventory', units: 'units', initialEquation: 'desired_inventory', nonNegative: true, description: 'Stock on hand; starts at its target' },
      { id: 'supply_line', name: 'supply_line', units: 'units', initialEquation: 'customer_demand_start * delivery_delay', nonNegative: true, description: 'Units ordered but not yet received; starts at the amount needed to deliver the starting demand' },
    ],
    flows: [
      { id: 'shipments', name: 'shipments', units: 'units/week', equation: 'MIN(customer_demand, inventory / min_shipment_time)', sourceStockId: 'inventory', destStockId: null, biflow: false, description: 'Units shipped to customers: what they ask for, limited to what is on hand' },
      { id: 'orders', name: 'orders', units: 'units/week', equation: 'MAX(0, expected_demand + gap_correction)', sourceStockId: null, destStockId: 'supply_line', biflow: false, description: 'Orders placed with the supplier: expected demand, plus a correction for the inventory gap and for the supply-line gap' },
      { id: 'receipts', name: 'receipts', units: 'units/week', equation: 'supply_line / delivery_delay', sourceStockId: 'supply_line', destStockId: 'inventory', biflow: false, description: 'Deliveries arriving: a first-order delay averaging delivery_delay weeks' },
    ],
    auxiliaries: [
      { id: 'customer_demand', name: 'customer_demand', units: 'units/week', equation: 'customer_demand_start + STEP(demand_step, step_time)', description: 'What customers ask for each week: steps up once' },
      { id: 'expected_demand', name: 'expected_demand', units: 'units/week', equation: 'SMOOTH(customer_demand, demand_averaging_time)', description: 'Forecast demand: customer demand averaged over demand_averaging_time weeks, so it lags the step' },
      { id: 'inventory_gap', name: 'inventory_gap', units: 'units', equation: 'desired_inventory - inventory', description: 'How far inventory is below its target (negative when above)' },
      { id: 'supply_line_gap', name: 'supply_line_gap', units: 'units', equation: 'expected_demand * delivery_delay - supply_line', description: 'How far the supply line is below what the expected demand needs over the delivery delay (negative when above)' },
      { id: 'gap_correction', name: 'gap_correction', units: 'units/week', equation: '(inventory_gap + supply_line_weight * supply_line_gap) / adjustment_time', description: 'Extra orders (or fewer, if negative) to close the inventory gap and the weighted supply-line gap over adjustment_time weeks' },
    ],
    constants: [
      { id: 'customer_demand_start', name: 'customer_demand_start', units: 'units/week', value: 10, description: 'Demand before the step' },
      { id: 'demand_step', name: 'demand_step', units: 'units/week', value: 5, description: 'Size of the step in demand' },
      { id: 'step_time', name: 'step_time', units: 'week', value: 10, description: 'When demand steps up' },
      { id: 'demand_averaging_time', name: 'demand_averaging_time', units: 'week', value: 4, description: 'How slowly the forecast follows demand' },
      { id: 'desired_inventory', name: 'desired_inventory', units: 'units', value: 100, description: 'Target stock on hand' },
      { id: 'adjustment_time', name: 'adjustment_time', units: 'week', value: 6, description: 'Weeks over which gaps are closed; shorter means more aggressive ordering' },
      { id: 'delivery_delay', name: 'delivery_delay', units: 'week', value: 8, description: 'Average weeks from order to delivery' },
      { id: 'min_shipment_time', name: 'min_shipment_time', units: 'week', value: 1, description: 'Fastest the stage can ship what it has on hand' },
      { id: 'supply_line_weight', name: 'supply_line_weight', units: '1', value: 0.2, min: 0, max: 1, description: 'How much attention ordering pays to the supply-line gap: 1 counts it fully, 0 ignores what is already on order' },
    ],
    tableFunctions: [],
    causalLinks: [
      { id: 'cl-inv-inventory-gap', fromId: 'inventory', toId: 'inventory_gap', polarity: '-', polaritySource: 'equation' },
      { id: 'cl-inv-gap-correction', fromId: 'inventory_gap', toId: 'gap_correction', polarity: '+', polaritySource: 'equation' },
      { id: 'cl-inv-correction-orders', fromId: 'gap_correction', toId: 'orders', polarity: '+', polaritySource: 'equation' },
      { id: 'cl-inv-supply-receipts', fromId: 'supply_line', toId: 'receipts', polarity: '+', polaritySource: 'equation' },
    ],
    goals: [
      { id: 'goal-inv-settles', label: 'Inventory back within 5% of target by week 120', metric: 'stock final value', variableId: 'inventory', operator: '>=', target: 95 },
    ],
    assumptions: [
      { id: 'as-inv-demand', name: 'One step in demand as a test input', text: 'Demand is 10 units a week and steps up by 5 at week 10. This is a test input to show the dynamics, not a forecast.' },
      { id: 'as-inv-forecast', name: 'Forecast by exponential smoothing', text: 'Expected demand is a first-order exponential average of customer demand over 4 weeks.' },
      { id: 'as-inv-ordering', name: 'Ordering rule: forecast plus partial gap correction', text: 'Orders are expected demand, plus the inventory gap and supply_line_weight times the supply-line gap, each closed over 6 weeks, never negative. A weight below 1 means the rule under-counts what is already on order, which is the misperception that drives the oscillation. The weight of 0.2 is a teaching value.' },
      { id: 'as-inv-delivery', name: 'First-order delivery delay', text: 'Units on order arrive at supply_line / delivery_delay, an average of 8 weeks with arrivals spread out. The supplier can always deliver what is ordered.' },
      { id: 'as-inv-shipping', name: 'Customers are served from stock', text: 'Shipments equal customer demand while stock lasts, and are limited to inventory / 1 week otherwise. Unmet demand is lost, not backlogged.' },
      { id: 'as-inv-values', name: 'Illustrative values', text: 'The starting stocks, target, delays and times are teaching values, not taken from the Beer Game or any real supply chain; no evidence is attached.' },
    ],
    backingLinks: [
      { id: 'bl-inv-demand-1', recordType: 'assumption', recordId: 'as-inv-demand', targetType: 'variable', targetId: 'customer_demand' },
      { id: 'bl-inv-demand-2', recordType: 'assumption', recordId: 'as-inv-demand', targetType: 'variable', targetId: 'customer_demand_start' },
      { id: 'bl-inv-demand-3', recordType: 'assumption', recordId: 'as-inv-demand', targetType: 'variable', targetId: 'demand_step' },
      { id: 'bl-inv-demand-4', recordType: 'assumption', recordId: 'as-inv-demand', targetType: 'variable', targetId: 'step_time' },
      { id: 'bl-inv-forecast-5', recordType: 'assumption', recordId: 'as-inv-forecast', targetType: 'variable', targetId: 'expected_demand' },
      { id: 'bl-inv-forecast-6', recordType: 'assumption', recordId: 'as-inv-forecast', targetType: 'variable', targetId: 'demand_averaging_time' },
      { id: 'bl-inv-ordering-7', recordType: 'assumption', recordId: 'as-inv-ordering', targetType: 'flow', targetId: 'orders' },
      { id: 'bl-inv-ordering-8', recordType: 'assumption', recordId: 'as-inv-ordering', targetType: 'variable', targetId: 'desired_inventory' },
      { id: 'bl-inv-ordering-9', recordType: 'assumption', recordId: 'as-inv-ordering', targetType: 'variable', targetId: 'adjustment_time' },
      { id: 'bl-inv-ordering-10', recordType: 'assumption', recordId: 'as-inv-ordering', targetType: 'variable', targetId: 'supply_line_weight' },
      { id: 'bl-inv-ordering-12', recordType: 'assumption', recordId: 'as-inv-ordering', targetType: 'causal_link', targetId: 'cl-inv-inventory-gap' },
      { id: 'bl-inv-ordering-20', recordType: 'assumption', recordId: 'as-inv-ordering', targetType: 'causal_link', targetId: 'cl-inv-gap-correction' },
      { id: 'bl-inv-ordering-23', recordType: 'assumption', recordId: 'as-inv-ordering', targetType: 'causal_link', targetId: 'cl-inv-correction-orders' },
      { id: 'bl-inv-ordering-24', recordType: 'assumption', recordId: 'as-inv-ordering', targetType: 'variable', targetId: 'gap_correction' },
      { id: 'bl-inv-ordering-21', recordType: 'assumption', recordId: 'as-inv-ordering', targetType: 'variable', targetId: 'inventory_gap' },
      { id: 'bl-inv-ordering-22', recordType: 'assumption', recordId: 'as-inv-ordering', targetType: 'variable', targetId: 'supply_line_gap' },
      { id: 'bl-inv-delivery-13', recordType: 'assumption', recordId: 'as-inv-delivery', targetType: 'flow', targetId: 'receipts' },
      { id: 'bl-inv-delivery-14', recordType: 'assumption', recordId: 'as-inv-delivery', targetType: 'variable', targetId: 'delivery_delay' },
      { id: 'bl-inv-delivery-15', recordType: 'assumption', recordId: 'as-inv-delivery', targetType: 'stock', targetId: 'supply_line' },
      { id: 'bl-inv-delivery-16', recordType: 'assumption', recordId: 'as-inv-delivery', targetType: 'causal_link', targetId: 'cl-inv-supply-receipts' },
      { id: 'bl-inv-shipping-17', recordType: 'assumption', recordId: 'as-inv-shipping', targetType: 'flow', targetId: 'shipments' },
      { id: 'bl-inv-shipping-18', recordType: 'assumption', recordId: 'as-inv-shipping', targetType: 'variable', targetId: 'min_shipment_time' },
      { id: 'bl-inv-values-19', recordType: 'assumption', recordId: 'as-inv-values', targetType: 'stock', targetId: 'inventory' },
    ],
    graph: {
      nodes: {
        orders: { x: 100, y: 638 },
        supply_line: { x: 330, y: 640 },
        receipts: { x: 600, y: 638 },
        inventory: { x: 800, y: 640 },
        shipments: { x: 1080, y: 638 },
        supply_line_gap: { x: 380, y: 420 },
        inventory_gap: { x: 850, y: 420 },
        customer_demand: { x: 1150, y: 420 },
        gap_correction: { x: 620, y: 190 },
        expected_demand: { x: 930, y: 190 },
        delivery_delay: { x: 490, y: 520 },
        desired_inventory: { x: 690, y: 520 },
        customer_demand_start: { x: 1150, y: 220 },
      },
      edges: [],
    },
    experimentDefaults: { stopTime: 120, dt: 0.125, timeUnit: 'weeks', integrationMethod: 'rk4', warmupPeriod: 0, seed: null, stochasticTerms: false, outputVariables: ['inventory', 'supply_line', 'orders', 'customer_demand'] },
  },

  {
    id: 'ref-workforce-supply',
    name: 'Workforce Pipeline',
    tags: ['workforce', 'goal seeking', 'delays'],
    description: 'Human resource pipeline model showing how hiring, training, and retirement flows affect workforce capacity over time. Illustrates the delay between hiring decisions and productive workforce capacity.',
    notes: `## What this model shows

How a hiring rule that only looks at experienced staff, combined with a two-year training pipeline, leaves an organisation permanently short. Under the default settings the workforce first rises slightly, to about **1,030 at year 1.5**, as the starting trainees graduate, then falls and settles at about **667 people, a third below the target of 1,000**.

## How it works

Two stocks in a pipeline: **trainees → workforce**.

- **hiring** = hiring_fraction x (desired_workforce - workforce), never negative: 10% of the gap each year. Trainees do not count towards the gap.
- **graduation** = trainees / training_time: trainees become experienced after 2 years on average.
- **retirement** = retirement_rate x workforce: 5% of experienced staff leave each year.

## Feedback loops

- **Hiring to close the gap (balancing):** a shortfall raises hiring, which (two years later) adds to the workforce and closes the gap. The training delay slows this loop.
- **Retirement (balancing):** the bigger the workforce, the more retire each year.
- **Training pipeline (balancing):** the more trainees there are, the more graduate.

**Why it settles short.** Hiring only happens while there is a gap, and retirement never stops. The workforce settles where the two balance: workforce = desired_workforce x hiring_fraction / (hiring_fraction + retirement_rate) = 1,000 x 0.1 / 0.15, about 667. This steady-state error is typical of a purely proportional correction rule.

## Things to try

- Raise **hiring_fraction** to 0.5: the workforce settles much closer to target (about 909), and the training delay now makes it overshoot and dip in small waves.
- Raise **retirement_rate** to 0.1: the workforce falls to 500.
- Raise **training_time** to 5 years: the long-run level barely changes, but more people sit in training (about 167) and the workforce dips to about 654 around year 25 before recovering.
- Add expected retirements to the hiring rule to remove the shortfall.`,
    stocks: [
      { id: 'workforce', name: 'workforce', units: 'people', initialEquation: '1000', nonNegative: true, description: 'Experienced, productive employees' },
      { id: 'trainees', name: 'trainees', units: 'people', initialEquation: '200', nonNegative: true, description: 'Employees in training' },
    ],
    flows: [
      { id: 'hiring', name: 'hiring', units: 'people/year', equation: 'MAX(0, hiring_fraction * (desired_workforce - workforce))', sourceStockId: null, destStockId: 'trainees', biflow: false },
      { id: 'graduation', name: 'graduation', units: 'people/year', equation: 'trainees / training_time', sourceStockId: 'trainees', destStockId: 'workforce', biflow: false },
      { id: 'retirement', name: 'retirement', units: 'people/year', equation: 'retirement_rate * workforce', sourceStockId: 'workforce', destStockId: null, biflow: false },
    ],
    auxiliaries: [],
    constants: [
      { id: 'desired_workforce', name: 'desired_workforce', units: 'people', value: 1000 },
      { id: 'hiring_fraction', name: 'hiring_fraction', units: '1/year', value: 0.1 },
      { id: 'training_time', name: 'training_time', units: 'years', value: 2 },
      { id: 'retirement_rate', name: 'retirement_rate', units: '1/year', value: 0.05 },
    ],
    tableFunctions: [],
    causalLinks: [
      { id: 'cl-wf-trainees-graduation', fromId: 'trainees', toId: 'graduation', polarity: '+' },
    ],
    goals: [],
    assumptions: [
      { id: 'as-wf-hiring', name: 'Hiring closes the workforce gap', text: 'Hiring each year is 10% of the gap between the desired workforce (1,000) and the experienced workforce, never negative. Trainees do not count towards the gap.' },
      { id: 'as-wf-training', name: 'Training takes two years, with no dropouts', text: 'Trainees become experienced after an average of 2 years (a first-order delay). Every trainee graduates; none leave during training.' },
      { id: 'as-wf-retirement', name: 'Retirement is the only way out', text: '5% of the experienced workforce leaves each year. The model has no other quits, layoffs or direct hiring of experienced staff.' },
    ],
    backingLinks: [
      { id: 'bl-wf-hiring-1', recordType: 'assumption', recordId: 'as-wf-hiring', targetType: 'flow', targetId: 'hiring' },
      { id: 'bl-wf-hiring-2', recordType: 'assumption', recordId: 'as-wf-hiring', targetType: 'variable', targetId: 'desired_workforce' },
      { id: 'bl-wf-hiring-3', recordType: 'assumption', recordId: 'as-wf-hiring', targetType: 'variable', targetId: 'hiring_fraction' },
      { id: 'bl-wf-training-4', recordType: 'assumption', recordId: 'as-wf-training', targetType: 'flow', targetId: 'graduation' },
      { id: 'bl-wf-training-5', recordType: 'assumption', recordId: 'as-wf-training', targetType: 'stock', targetId: 'trainees' },
      { id: 'bl-wf-training-6', recordType: 'assumption', recordId: 'as-wf-training', targetType: 'variable', targetId: 'training_time' },
      { id: 'bl-wf-retirement-7', recordType: 'assumption', recordId: 'as-wf-retirement', targetType: 'flow', targetId: 'retirement' },
      { id: 'bl-wf-retirement-8', recordType: 'assumption', recordId: 'as-wf-retirement', targetType: 'stock', targetId: 'workforce' },
      { id: 'bl-wf-retirement-9', recordType: 'assumption', recordId: 'as-wf-retirement', targetType: 'variable', targetId: 'retirement_rate' },
      { id: 'bl-wf-training-10', recordType: 'assumption', recordId: 'as-wf-training', targetType: 'causal_link', targetId: 'cl-wf-trainees-graduation' },
    ],
    graph: { nodes: {}, edges: [] },
    experimentDefaults: { stopTime: 50, dt: 0.5, timeUnit: 'years', integrationMethod: 'rk4', warmupPeriod: 0, seed: null, stochasticTerms: false, outputVariables: ['workforce', 'trainees'] },
  },

  {
    id: 'ref-thermostat',
    name: 'Thermostat',
    tags: ['engineering', 'goal seeking', 'table functions'],
    description: 'A room heated by a proportional thermostat over a 24-hour day, while heat leaks out to an outdoor temperature that is coldest before dawn and warmest mid-afternoon. The room settles just under its 20 degC setpoint; narrow the proportional band towards zero to see an on/off switch chatter.',
    notes: `## What this model shows

How a thermostat holds a room near its setpoint over a 24-hour day while the outdoor temperature swings from 6.5 degC before dawn to 19 degC mid-afternoon. Under the default settings the room warms from 18 degC and then sits **just under the 20 degC setpoint** (about 19.4 to 19.95 degC once it has warmed up), with the heater working hard overnight and almost off in the afternoon.

## How it works

One stock, **room_temperature**, with heat flowing in and out.

- **heating_flow** = heater_power (3 degC an hour) x heater_output.
- **heater_demand** = (setpoint - room_temperature) / proportional_band, and **heater_output** keeps it between 0 (off) and 1 (full power). The heater is off at the setpoint and at full power 1 degC below it.
- **heat_loss_flow** = heat_loss_rate (0.15 an hour) x (room_temperature - ambient_temperature): the warmer the room is than outside, the faster it loses heat.
- **ambient_temperature** comes from a lookup table of the day's outdoor temperature.

## Feedback loops

- **Thermostat control (balancing):** a cooler room turns the heater up, which warms the room back towards the setpoint.
- **Heat loss (balancing):** a warmer room loses heat faster, pulling it towards the outdoor temperature.

The two balance at a temperature a little below the setpoint. The colder it is outside, the more heat is needed, so the further below the setpoint the room sits; this offset is typical of proportional control.

## Things to try

- Narrow **proportional_band** to 0.05: the room holds almost exactly 20 degC, but the heater flicks on and off every time step (chatter), and the results start to depend on the step size.
- Widen **proportional_band** to 3: the heater is gentler and the room sits further below the setpoint (about 18.6 degC at midnight).
- Double **heat_loss_rate** to 0.3, or halve **heater_power** to 1.5: the heater runs flat out overnight and still cannot hold the room, which drops to between 17 and 17.5 degC around dawn.`,
    stocks: [
      { id: 'room_temperature', name: 'room_temperature', units: 'degC', initialEquation: '18', nonNegative: false, description: 'Current room temperature' },
    ],
    flows: [
      { id: 'heating_flow', name: 'heating_flow', units: 'degC/hour', equation: 'heater_power * heater_output', sourceStockId: null, destStockId: 'room_temperature', biflow: false, description: 'Heat the heater adds: its full power scaled by how far it is turned up' },
      { id: 'heat_loss_flow', name: 'heat_loss_flow', units: 'degC/hour', equation: 'heat_loss_rate * (room_temperature - ambient_temperature)', sourceStockId: 'room_temperature', destStockId: null, biflow: false },
    ],
    auxiliaries: [
      { id: 'ambient_temperature', name: 'ambient_temperature', units: 'degC', equation: 'LOOKUP(ambient_temp_table, TIME)', description: 'Outside temperature over the day — coldest before dawn, warmest mid-afternoon' },
      { id: 'heater_demand', name: 'heater_demand', units: '1', equation: '(setpoint - room_temperature) / proportional_band', description: 'How far the room is below the setpoint, measured in proportional bands: 0 at the setpoint, 1 a full band below it. Negative when the room is warmer than the setpoint' },
      { id: 'heater_output', name: 'heater_output', units: '1', equation: 'MIN(1, MAX(0, heater_demand))', description: 'How far the heater is turned up, from 0 (off) to 1 (full power): the demand, kept within what the heater can do' },
    ],
    constants: [
      { id: 'setpoint', name: 'setpoint', units: 'degC', value: 20, description: 'Desired room temperature; the heater is off at or above it' },
      { id: 'heater_power', name: 'heater_power', units: 'degC/hour', value: 3, description: 'Heating rate at full power (heater_output = 1)' },
      { id: 'heat_loss_rate', name: 'heat_loss_rate', units: '1/hour', value: 0.15, description: 'Fractional heat loss to ambient' },
      { id: 'proportional_band', name: 'proportional_band', units: 'degC', value: 1, min: 0.01, max: 4, description: 'How many degrees below the setpoint the heater reaches full power; it turns down in proportion as the room warms and is off at the setpoint. A narrower band controls more tightly; a band close to zero brings back an on/off switch that chatters at the step size' },
    ],
    tableFunctions: [
      {
        id: 'ambient_temp_table', name: 'ambient_temp_table', inputVariableId: null, outputUnits: 'degC', interpolation: 'linear',
        description: 'Outdoor air temperature over one day (degC by hour), driving the room\'s heat loss.',
        xyData: [
          { x: 0, y: 9 }, { x: 1, y: 8 }, { x: 2, y: 7.5 }, { x: 3, y: 7 }, { x: 4, y: 6.5 }, { x: 5, y: 6.5 },
          { x: 6, y: 7 }, { x: 7, y: 8 }, { x: 8, y: 10 }, { x: 9, y: 12 }, { x: 10, y: 14 }, { x: 11, y: 16 },
          { x: 12, y: 17.5 }, { x: 13, y: 18.5 }, { x: 14, y: 19 }, { x: 15, y: 19 }, { x: 16, y: 18.5 }, { x: 17, y: 17 },
          { x: 18, y: 15 }, { x: 19, y: 13 }, { x: 20, y: 11.5 }, { x: 21, y: 10.5 }, { x: 22, y: 10 }, { x: 23, y: 9.5 }, { x: 24, y: 9 },
        ],
      },
    ],
    causalLinks: [], goals: [],
    assumptions: [
      { id: 'as-th-heat-balance', name: 'One room temperature, heat loss in proportion to the gap', text: 'The room is a single, well-mixed temperature starting at 18 degC. It loses 15% of the gap to the outdoor temperature each hour, and the heater at full power warms it by 3 degC an hour. Both rates are illustrative, not measured for a real building.' },
      { id: 'as-th-control', name: 'Proportional thermostat', text: 'The heater is off at the 20 degC setpoint, runs at full power 1 degC below it, and turns up in proportion in between. This is a modelling choice so the room settles instead of switching every time step; many real thermostats are on/off with a hysteresis gap instead.' },
      { id: 'as-th-ambient', name: 'Illustrative outdoor temperature', text: 'The outdoor temperature follows a made-up cool day, from 6.5 degC before dawn to 19 degC mid-afternoon. It is not measured weather data.' },
    ],
    backingLinks: [
      { id: 'bl-th-heat-balance-1', recordType: 'assumption', recordId: 'as-th-heat-balance', targetType: 'stock', targetId: 'room_temperature' },
      { id: 'bl-th-heat-balance-2', recordType: 'assumption', recordId: 'as-th-heat-balance', targetType: 'flow', targetId: 'heat_loss_flow' },
      { id: 'bl-th-heat-balance-3', recordType: 'assumption', recordId: 'as-th-heat-balance', targetType: 'flow', targetId: 'heating_flow' },
      { id: 'bl-th-heat-balance-4', recordType: 'assumption', recordId: 'as-th-heat-balance', targetType: 'variable', targetId: 'heat_loss_rate' },
      { id: 'bl-th-heat-balance-5', recordType: 'assumption', recordId: 'as-th-heat-balance', targetType: 'variable', targetId: 'heater_power' },
      { id: 'bl-th-control-6', recordType: 'assumption', recordId: 'as-th-control', targetType: 'variable', targetId: 'heater_demand' },
      { id: 'bl-th-control-7', recordType: 'assumption', recordId: 'as-th-control', targetType: 'variable', targetId: 'heater_output' },
      { id: 'bl-th-control-8', recordType: 'assumption', recordId: 'as-th-control', targetType: 'variable', targetId: 'setpoint' },
      { id: 'bl-th-control-9', recordType: 'assumption', recordId: 'as-th-control', targetType: 'variable', targetId: 'proportional_band' },
      { id: 'bl-th-ambient-10', recordType: 'assumption', recordId: 'as-th-ambient', targetType: 'variable', targetId: 'ambient_temperature' },
    ],
    graph: {
      nodes: {
        room_temperature: { x: 294, y: 558 },
        heating_flow: { x: 106, y: 556 },
        heat_loss_flow: { x: 534, y: 556 },
        heater_demand: { x: 520, y: 330 },
        heater_output: { x: 190, y: 230 },
        ambient_temperature: { x: 800, y: 330 },
        ambient_temp_table: { x: 950, y: 330 },
      },
      edges: [],
    },
    experimentDefaults: { stopTime: 24, dt: 0.1, timeUnit: 'hours', integrationMethod: 'rk4', warmupPeriod: 0, seed: null, stochasticTerms: false, outputVariables: ['room_temperature', 'ambient_temperature'] },
  },

  {
    id: 'ref-order-fulfillment',
    name: 'Order Fulfillment Delays',
    tags: ['supply chain', 'overshoot', 'delays'],
    description: 'Demonstrates the difference between an information delay (demand forecasting, via SMOOTH) and a material delay (shipping lead time, via DELAY3). Customer demand steps up partway through the run; because the forecast and the shipments both lag, inventory dips well below target before recovering — the classic delay-induced overshoot seen in real supply chains.',
    notes: `## What this model shows

How two kinds of delay, a slow demand forecast and a shipping lead time, make inventory overshoot when demand changes. Demand steps up from 100 to 150 units a week at week 30. Inventory, which held steady at its 600-unit target, **falls to about 280 at week 40**, then **overshoots to about 650 at week 60** before settling back near target. The chart starts at week 20 because the first 20 weeks are a warm-up.

## How it works

One stock, **inventory**, filled by shipments and drained by sales.

- **sales** = customer_demand. When demand outruns stock, inventory goes negative, standing for a backlog.
- **perceived_demand** = SMOOTH(customer_demand, 4 weeks): an **information delay**. The forecast catches up with real demand gradually.
- **orders_placed** = perceived_demand + (desired_inventory - inventory) / adjustment_time, never negative.
- **shipments_received** = DELAY3(orders_placed, 6 weeks): a **material delay**. Orders arrive spread out, on average 6 weeks after they are placed.

## Feedback loops

- **Inventory correction (balancing):** low inventory raises orders, which arrive 6 weeks later and refill it.

The ordering rule ignores orders already in transit. When inventory is low it keeps ordering more, even though plenty is already on the way, so when those shipments land inventory overshoots the target. That is the delay-induced overshoot.

## Things to try

- Cut **demand_smoothing_time** to 1 week: the forecast reacts faster and the dip is shallower (about 340).
- Cut **shipping_delay** to 3 weeks: the dip is about 390 and there is no overshoot.
- Cut **adjustment_time** to 4 weeks: ordering is more aggressive and inventory overshoots further (to about 740). At 2 weeks it swings in growing waves.
- Raise **adjustment_time** to 16 weeks: no overshoot, but a deeper, slower dip (about 237).`,
    stocks: [
      { id: 'inventory', name: 'inventory', units: 'units', initialEquation: '600', nonNegative: false, description: 'Stock on hand (goes negative if demand outpaces shipments, representing backlog)' },
    ],
    flows: [
      { id: 'shipments_received', name: 'shipments_received', units: 'units/week', equation: 'DELAY3(orders_placed, shipping_delay)', sourceStockId: null, destStockId: 'inventory', biflow: false },
      { id: 'sales', name: 'sales', units: 'units/week', equation: 'customer_demand', sourceStockId: 'inventory', destStockId: null, biflow: false },
    ],
    auxiliaries: [
      { id: 'customer_demand', name: 'customer_demand', units: 'units/week', equation: 'base_demand + STEP(demand_increase, step_time)', description: 'Actual demand — steps up partway through the run' },
      { id: 'perceived_demand', name: 'perceived_demand', units: 'units/week', equation: 'SMOOTH(customer_demand, demand_smoothing_time)', description: 'Forecast demand — lags actual demand (information delay)' },
      { id: 'orders_placed', name: 'orders_placed', units: 'units/week', equation: 'MAX(0, perceived_demand + (desired_inventory - inventory) / adjustment_time)', description: 'Orders placed with the supplier: forecast demand plus an inventory correction' },
    ],
    constants: [
      { id: 'base_demand', name: 'base_demand', units: 'units/week', value: 100, description: 'Starting demand level' },
      { id: 'demand_increase', name: 'demand_increase', units: 'units/week', value: 50, description: 'Size of the demand step' },
      { id: 'step_time', name: 'step_time', units: 'week', value: 30, description: 'When customer demand steps up' },
      { id: 'demand_smoothing_time', name: 'demand_smoothing_time', units: 'week', value: 4, description: 'Information delay: how slowly the forecast catches up to actual demand' },
      { id: 'shipping_delay', name: 'shipping_delay', units: 'week', value: 6, description: 'Material delay: lead time from order placed to shipment received' },
      { id: 'desired_inventory', name: 'desired_inventory', units: 'units', value: 600, description: 'Target inventory level' },
      { id: 'adjustment_time', name: 'adjustment_time', units: 'week', value: 8, description: 'How aggressively orders correct an inventory gap' },
    ],
    tableFunctions: [], causalLinks: [], goals: [],
    assumptions: [
      { id: 'as-of-demand', name: 'Step in demand as a test input', text: 'Demand is 100 units a week and steps up by 50 at week 30. This is a test input to show the delays, not a forecast.' },
      { id: 'as-of-forecast', name: 'Forecast by exponential smoothing', text: 'The demand forecast is first-order exponential smoothing of actual demand over 4 weeks (an information delay).' },
      { id: 'as-of-ordering', name: 'Ordering rule ignores the supply line', text: 'Orders are the forecast plus the gap to the 600-unit inventory target closed over 8 weeks, never negative. Orders already in transit are not counted, which is what makes inventory overshoot.' },
      { id: 'as-of-shipping', name: 'Six-week third-order shipping delay', text: 'Orders arrive through a third-order material delay averaging 6 weeks, and the supplier can always ship everything ordered.' },
      { id: 'as-of-backlog', name: 'Unmet demand becomes backlog', text: 'Sales always equal demand. When demand outruns stock, inventory goes negative, which stands for a backlog of orders still to be filled.' },
    ],
    backingLinks: [
      { id: 'bl-of-demand-1', recordType: 'assumption', recordId: 'as-of-demand', targetType: 'variable', targetId: 'customer_demand' },
      { id: 'bl-of-demand-2', recordType: 'assumption', recordId: 'as-of-demand', targetType: 'variable', targetId: 'base_demand' },
      { id: 'bl-of-demand-3', recordType: 'assumption', recordId: 'as-of-demand', targetType: 'variable', targetId: 'demand_increase' },
      { id: 'bl-of-demand-4', recordType: 'assumption', recordId: 'as-of-demand', targetType: 'variable', targetId: 'step_time' },
      { id: 'bl-of-forecast-5', recordType: 'assumption', recordId: 'as-of-forecast', targetType: 'variable', targetId: 'perceived_demand' },
      { id: 'bl-of-forecast-6', recordType: 'assumption', recordId: 'as-of-forecast', targetType: 'variable', targetId: 'demand_smoothing_time' },
      { id: 'bl-of-ordering-7', recordType: 'assumption', recordId: 'as-of-ordering', targetType: 'variable', targetId: 'orders_placed' },
      { id: 'bl-of-ordering-8', recordType: 'assumption', recordId: 'as-of-ordering', targetType: 'variable', targetId: 'desired_inventory' },
      { id: 'bl-of-ordering-9', recordType: 'assumption', recordId: 'as-of-ordering', targetType: 'variable', targetId: 'adjustment_time' },
      { id: 'bl-of-shipping-10', recordType: 'assumption', recordId: 'as-of-shipping', targetType: 'flow', targetId: 'shipments_received' },
      { id: 'bl-of-shipping-11', recordType: 'assumption', recordId: 'as-of-shipping', targetType: 'variable', targetId: 'shipping_delay' },
      { id: 'bl-of-backlog-12', recordType: 'assumption', recordId: 'as-of-backlog', targetType: 'flow', targetId: 'sales' },
      { id: 'bl-of-backlog-13', recordType: 'assumption', recordId: 'as-of-backlog', targetType: 'stock', targetId: 'inventory' },
    ],
    graph: {
      nodes: {
        inventory: { x: 480, y: 640 },
        shipments_received: { x: 170, y: 638 },
        sales: { x: 880, y: 638 },
        orders_placed: { x: 300, y: 330 },
        perceived_demand: { x: 640, y: 330 },
        customer_demand: { x: 980, y: 330 },
      },
      edges: [],
    },
    experimentDefaults: { stopTime: 80, dt: 0.125, timeUnit: 'weeks', integrationMethod: 'rk4', warmupPeriod: 20, seed: null, stochasticTerms: false, outputVariables: ['inventory', 'customer_demand', 'perceived_demand', 'orders_placed', 'shipments_received'] },
  },

  {
    id: 'ref-population-collapse',
    name: 'Population Collapse',
    tags: ['environment', 'overshoot and collapse', 'sub-models', 'table functions'],
    description: 'Overshoot-and-collapse world population model, checked against UN population estimates for 1950–2025 (2.48B → ~8.2B, typically within about 1.5%). Population grows on "Adequacy of the Ecosystem to Support Continued Growth" (headroom below Carrying Capacity), while per-person resource consumption depletes the Resource Base. Once about a fifth of the resource base is gone, a tipping point (the Effect of Depletion on Carrying Capacity table) drags Carrying Capacity down fast: population peaks at about 9.7B in the late 2060s, overshoots, and collapses through the 2070s and 2080s to about 6.2B by 2100. Two sub-models (Pop and Resources) linked by two resource lookup tables and an XIDZ carrying-capacity ratio.',
    notes: `## What this model shows

An overshoot-and-collapse scenario for world population: growth is sustainable while resources remain abundant, but the population overshoots what the shrinking resource base can carry and then collapses. The model is checked against UN World Population Prospects 2024 estimates for 1950-2025 (2.5B to 8.2B people; Run → Fit to data reports it typically 1.4% away, and about 2% low by 2020); under the default settings population peaks at about 9.7 billion in the late 2060s (year 2067) and then collapses, to about 9.3 billion by 2080 and 6.2 billion by 2100.

## How it works

Two coupled sub-models, one fast stock (**Population**) and one slow stock (**Actual Resource Base**). Both physical quantities are constrained to be non-negative; Net Growth remains a two-way flow so the population can decline.

**Pop sub-model**

- **Population** grows through **Net Growth**, the product of population and a growth rate that shrinks as the ecosystem fills up.
- **Fractional net growth rate** = *Baseline Fractional Growth Rate* x *Adequacy of the Ecosystem to Support Continued Growth*. The adequacy term is 1 - (Population / Carrying Capacity): with lots of headroom it sits near 1 and growth runs near its baseline; once population meets or exceeds carrying capacity it turns zero and then negative, so growth stalls and then reverses. **Net Growth** is a two-way flow, so a negative rate really does shrink the population.

**Resources sub-model**

- **Actual Resource Base** is drained by **Resource Consumption** = Population x *Effect of Resources* x *Baseline Annual Consumption per Person*.
- **Carrying Capacity** is not a stock - it is derived from the resource base: XIDZ(Resource Base, Desired Consumption per Person, 0), i.e. "how many people can the remaining resources support at the current per-person drawdown?", multiplied by the **Effect of Depletion on Carrying Capacity**.
- **Effect of Depletion on Carrying Capacity** is the tipping point. It is a lookup on the same depletion ratio: 1 while at least 80% of the resource base remains, then falling steeply (0.9 at 77%, 0.4 at 72%, 0.1 at 65%). The base drops through that range in the late 2060s and 2070s, and that is what turns overshoot into collapse. Without it, population would only track a slowly shrinking carrying capacity and ease down.
- **Effect of Resources** is a lookup table on **Ratio of Actual to Initial Resource Base** (the fraction of the original resource base still remaining). The curve stays near 1 while resources are abundant and only drops sharply once the base is severely depleted - a soft rationing or conservation response.

## The underlying thinking

**Why it collapses.** Carrying capacity is not fixed; it moves with the resource stock. Population can grow far faster than the resource base can shrink, so the system is set up to overshoot: the population keeps growing while the resources that set the ceiling quietly drain away. Once depletion passes the tipping point, carrying capacity drops below population, and the same growth engine that built the peak now drives it down - far faster than it rose.

**Feedback mechanisms.**

- A **balancing loop**: population growth fills the headroom below carrying capacity, which slows further growth (classic logistic-style stabilisation).
- A second **balancing loop**, through resource depletion: more population raises consumption, depletes resources, lowers carrying capacity and reduces population growth. Its delayed effect and the steep depletion lookup can drive overshoot and collapse. The direct Population-to-Net-Growth effect changes sign when the fractional growth rate turns negative, so it has no single structural polarity.

**Calibration choices.** Initial values are the real 1950 numbers. The 2.7% per year baseline growth rate reproduces the observed ~2%/yr peak of the 1960s. **Desired Years of Resources** (275 years) sets the per-person drawdown that places carrying capacity so the trajectory tracks the UN population estimates through 2025. The **Effect of Resources** curve is deliberately flat until the resource base drops below roughly a third of its initial value, so the model does not throttle consumption before scarcity actually bites. The tipping point sits at 80% remaining because the base is still above that in 2025, so the historical run is untouched; where it sits after that is a judgment, not data.

## Things to try

- Raise or lower **Desired Years of Resources** and watch when (or whether) the collapse arrives - it directly sets the sustainable ceiling.
- Edit the **Effect of Resources** curve to model aggressive conservation and see how late an intervention still avoids collapse.
- Move or soften the **Effect of Depletion on Carrying Capacity** curve: the later or gentler the tipping point, the later and slower the collapse. Flatten it to 1 everywhere and population just eases down.
- Extend **stopTime** past 2100 to see how the system settles after the crash.`,
    stocks: [
      { id: 'population', name: 'Population', units: 'people', initialEquation: '"Initial Population"', nonNegative: true, subModelId: 'pop', description: 'World population, starting at the real 1950 value (2.48B)' },
      { id: 'resource_base', name: 'Actual Resource Base', units: 'resources', initialEquation: '"Initial Resource Base"', nonNegative: true, subModelId: 'resources', description: 'Stock of available resources, drained by per-person consumption' },
    ],
    flows: [
      { id: 'net_growth', name: 'Net Growth', units: 'people/year', equation: 'Population*"Fractional net growth rate"', sourceStockId: null, destStockId: 'population', biflow: true, subModelId: 'pop', description: 'Population change driven by the ecosystem-constrained growth rate. Two-way: it turns negative, shrinking the population, once population exceeds carrying capacity' },
      { id: 'resource_consumption', name: 'Resource Consumption', units: 'resources/year', equation: 'Population*"Effect of Resources"*"Baseline Annual Consumption per Person"', sourceStockId: 'resource_base', destStockId: null, biflow: false, subModelId: 'resources', description: 'Depletion of the resource base by the whole population' },
    ],
    auxiliaries: [
      { id: 'fractional_net_growth_rate', name: 'Fractional net growth rate', units: '1/year', equation: '"Baseline Fractional Growth Rate"*"Adequacy of the Ecosystem to Support Continued Growth"', subModelId: 'pop', description: 'Per-person annual growth, damped as population approaches carrying capacity' },
      { id: 'ratio_population_carrying', name: 'Ratio of Population to Carrying Capacity', units: '1', equation: 'Population/"Carrying Capacity"', subModelId: 'pop', description: 'How full the ecosystem is: >1 means overshoot' },
      { id: 'adequacy_ecosystem', name: 'Adequacy of the Ecosystem to Support Continued Growth', units: '1', equation: '1-"Ratio of Population to Carrying Capacity"', subModelId: 'pop', description: 'Remaining headroom below carrying capacity; negative past the peak' },
      { id: 'carrying_capacity', name: 'Carrying Capacity', units: 'people', equation: 'XIDZ("Actual Resource Base","Desired Resource Consumption Per Person",0)*"Effect of Depletion on Carrying Capacity"', subModelId: 'resources', description: 'Population the current resource base can sustain, cut back sharply once depletion passes a tipping point' },
      { id: 'ratio_resource_base', name: 'Ratio of Actual to Initial Resource Base', units: '1', equation: '"Actual Resource Base"/"Initial Resource Base"', subModelId: 'resources', description: 'Resource depletion ratio feeding the Effect of Resources table' },
      { id: 'desired_consumption_per_person', name: 'Desired Resource Consumption Per Person', units: 'resources/person', equation: '"Baseline Annual Consumption per Person"*"Desired Years of Resources"', subModelId: 'resources', description: 'Per-person resource demand; dividing the resource base by this yields carrying capacity' },
    ],
    constants: [
      { id: 'baseline_fractional_growth_rate', name: 'Baseline Fractional Growth Rate', units: '1/year', value: 0.027, subModelId: 'pop', description: 'Maximum growth rate with ample ecosystem headroom (calibrated to the real ~2%/yr 1960s peak)' },
      { id: 'desired_years_of_resources', name: 'Desired Years of Resources', units: 'years', value: 275, subModelId: 'resources', description: 'Reserve target per person; sets carrying capacity near ~13B (calibrated to UN projections)' },
      { id: 'initial_resource_base', name: 'Initial Resource Base', units: 'resources', value: 25000000000, subModelId: 'resources', description: 'Starting resource stock (arbitrary scale)' },
      { id: 'baseline_annual_consumption', name: 'Baseline Annual Consumption per Person', units: 'resources/(person*year)', value: 0.007, subModelId: 'resources', description: 'Per-person resource drawdown rate' },
      { id: 'initial_population', name: 'Initial Population', units: 'people', value: 2477674732, subModelId: 'pop', description: 'Real world population in 1950' },
    ],
    tableFunctions: [
      {
        id: 'effect_of_resources', name: 'Effect of Resources', inputVariableId: 'ratio_resource_base', outputUnits: '1', interpolation: 'linear',
        description: 'Multiplier on per-capita resource drawdown as the remaining resource base falls - deliberately flat until the base drops below roughly a third of its initial value, so consumption is not throttled before scarcity bites.',
        xyData: [
          { x: 0, y: 0 }, { x: 0.1, y: 0.63 }, { x: 0.2, y: 0.86 }, { x: 0.3, y: 0.95 }, { x: 0.4, y: 0.98 },
          { x: 0.5, y: 0.99 }, { x: 0.6, y: 0.997 }, { x: 0.7, y: 0.999 }, { x: 0.8, y: 0.999 }, { x: 0.9, y: 0.999 }, { x: 1, y: 1 },
        ],
      },
      {
        id: 'effect_of_depletion', name: 'Effect of Depletion on Carrying Capacity', inputVariableId: 'ratio_resource_base', outputUnits: '1', interpolation: 'linear',
        description: 'Tipping point: carrying capacity is unaffected while at least 80% of the initial resource base remains, then falls steeply - to 90% at 77% remaining, 40% at 72% and 10% at 65%. Illustrative and contested: no source.',
        xyData: [
          { x: 0, y: 0 }, { x: 0.65, y: 0.1 }, { x: 0.72, y: 0.4 }, { x: 0.77, y: 0.9 }, { x: 0.8, y: 1 }, { x: 1, y: 1 },
        ],
      },
    ],
    causalLinks: [
      { id: 'cl-pc-pop-consumption', fromId: 'population', toId: 'resource_consumption', polarity: '+', polaritySource: 'equation' },
      { id: 'cl-pc-capacity-ratio', fromId: 'carrying_capacity', toId: 'ratio_population_carrying', polarity: '-', polaritySource: 'equation' },
      { id: 'cl-pc-ratio-adequacy', fromId: 'ratio_population_carrying', toId: 'adequacy_ecosystem', polarity: '-', polaritySource: 'equation' },
      { id: 'cl-pc-adequacy-rate', fromId: 'adequacy_ecosystem', toId: 'fractional_net_growth_rate', polarity: '+', polaritySource: 'equation' },
      { id: 'cl-pc-rate-growth', fromId: 'fractional_net_growth_rate', toId: 'net_growth', polarity: '+', polaritySource: 'equation' },
      { id: 'cl-pc-base-ratio', fromId: 'resource_base', toId: 'ratio_resource_base', polarity: '+', polaritySource: 'equation' },
    ],
    goals: [],
    evidence: [
      {
        id: 'ev-pc-un-wpp', type: 'data',
        description: 'World population, 1950-2025, from the UN World Population Prospects 2024 (medium variant), as tabulated by Worldometer',
        source: 'United Nations, DESA Population Division, World Population Prospects 2024; https://www.worldometers.info/world-population/world-population-by-year/',
        strength: 0.9, dateCaptured: '2026-11-28',
        dataPoints: [
          { time: 1950, value: 2493092848 }, { time: 1960, value: 3015470894 }, { time: 1970, value: 3694683794 },
          { time: 1980, value: 4447606236 }, { time: 1990, value: 5327803110 }, { time: 2000, value: 6171702994 },
          { time: 2010, value: 7021732148 }, { time: 2020, value: 7887001292 }, { time: 2025, value: 8231613070 },
        ],
      },
    ],
    subModels: [
      { id: 'pop', name: 'Pop', color: '#3498DB', headlineVariableId: null },
      { id: 'resources', name: 'Resources', color: '#1ABC9C', headlineVariableId: null },
    ],
    assumptions: [
      { id: 'as-pc-growth', name: 'Growth slows as population nears carrying capacity', text: 'Net growth is population x a baseline rate of 2.7% a year x (1 - population / carrying capacity), so growth falls to zero when population reaches carrying capacity.' },
      { id: 'as-pc-carrying-capacity', name: 'Carrying capacity set by the remaining resources', text: 'Carrying capacity is the resource base divided by what each person wants in reserve: annual consumption per person x 275 desired years of resources, then cut back by the depletion tipping point.' },
      { id: 'as-pc-resources', name: 'One non-renewable resource base', text: 'All resources are one aggregate stock on an arbitrary scale (25 billion units) that never regenerates. Each person uses 0.007 units a year, scaled down by the Effect of Resources curve, which is a judgment: flat until the base falls below about a third of its starting size.' },
      { id: 'as-pc-tipping-point', name: 'Carrying capacity tips once a fifth of resources are gone', text: 'Carrying capacity is unaffected while at least 80% of the initial resource base remains, then falls steeply: to 90% of its value at 77% remaining, 40% at 72% and 10% at 65%. These points were chosen so the 1950-2026 run is unchanged and the collapse comes in the 2070s, as the model sets out to show. They are illustrative, with no source.', contested: true },
      { id: 'as-pc-calibration', name: 'Calibrated to world population, 1950-2025', text: 'The starting value 2,477,674,732 is given as the real 1950 population, the 2.7% growth rate is chosen to reproduce the 1960s peak of about 2% a year, and 275 years of desired resources places carrying capacity near 13 billion. The UN World Population Prospects 2024 figures for 1950-2025 are attached as evidence on Population, and Run → Fit to data finds the model typically 1.4% away from them. The 13 billion carrying capacity itself has no source and stays an assumption.', contested: true },
    ],
    backingLinks: [
      { id: 'bl-pc-growth-1', recordType: 'assumption', recordId: 'as-pc-growth', targetType: 'flow', targetId: 'net_growth' },
      { id: 'bl-pc-growth-2', recordType: 'assumption', recordId: 'as-pc-growth', targetType: 'variable', targetId: 'fractional_net_growth_rate' },
      { id: 'bl-pc-growth-3', recordType: 'assumption', recordId: 'as-pc-growth', targetType: 'variable', targetId: 'adequacy_ecosystem' },
      { id: 'bl-pc-growth-4', recordType: 'assumption', recordId: 'as-pc-growth', targetType: 'variable', targetId: 'ratio_population_carrying' },
      { id: 'bl-pc-carrying-capacity-5', recordType: 'assumption', recordId: 'as-pc-carrying-capacity', targetType: 'variable', targetId: 'carrying_capacity' },
      { id: 'bl-pc-carrying-capacity-6', recordType: 'assumption', recordId: 'as-pc-carrying-capacity', targetType: 'variable', targetId: 'desired_consumption_per_person' },
      { id: 'bl-pc-carrying-capacity-7', recordType: 'assumption', recordId: 'as-pc-carrying-capacity', targetType: 'variable', targetId: 'desired_years_of_resources' },
      { id: 'bl-pc-resources-8', recordType: 'assumption', recordId: 'as-pc-resources', targetType: 'stock', targetId: 'resource_base' },
      { id: 'bl-pc-resources-9', recordType: 'assumption', recordId: 'as-pc-resources', targetType: 'flow', targetId: 'resource_consumption' },
      { id: 'bl-pc-resources-10', recordType: 'assumption', recordId: 'as-pc-resources', targetType: 'variable', targetId: 'initial_resource_base' },
      { id: 'bl-pc-resources-11', recordType: 'assumption', recordId: 'as-pc-resources', targetType: 'variable', targetId: 'baseline_annual_consumption' },
      { id: 'bl-pc-resources-12', recordType: 'assumption', recordId: 'as-pc-resources', targetType: 'variable', targetId: 'ratio_resource_base' },
      { id: 'bl-pc-tipping-point-1', recordType: 'assumption', recordId: 'as-pc-tipping-point', targetType: 'variable', targetId: 'carrying_capacity' },
      { id: 'bl-pc-calibration-13', recordType: 'assumption', recordId: 'as-pc-calibration', targetType: 'variable', targetId: 'initial_population' },
      { id: 'bl-pc-calibration-14', recordType: 'assumption', recordId: 'as-pc-calibration', targetType: 'variable', targetId: 'baseline_fractional_growth_rate' },
      { id: 'bl-pc-calibration-15', recordType: 'assumption', recordId: 'as-pc-calibration', targetType: 'stock', targetId: 'population' },
      { id: 'bl-pc-link-1', recordType: 'assumption', recordId: 'as-pc-resources', targetType: 'causal_link', targetId: 'cl-pc-pop-consumption' },
      { id: 'bl-pc-link-2', recordType: 'assumption', recordId: 'as-pc-growth', targetType: 'causal_link', targetId: 'cl-pc-capacity-ratio' },
      { id: 'bl-pc-link-3', recordType: 'assumption', recordId: 'as-pc-growth', targetType: 'causal_link', targetId: 'cl-pc-ratio-adequacy' },
      { id: 'bl-pc-link-4', recordType: 'assumption', recordId: 'as-pc-growth', targetType: 'causal_link', targetId: 'cl-pc-adequacy-rate' },
      { id: 'bl-pc-link-5', recordType: 'assumption', recordId: 'as-pc-growth', targetType: 'causal_link', targetId: 'cl-pc-rate-growth' },
      { id: 'bl-pc-link-6', recordType: 'assumption', recordId: 'as-pc-resources', targetType: 'causal_link', targetId: 'cl-pc-base-ratio' },
      { id: 'bl-pc-un-wpp', recordType: 'evidence', recordId: 'ev-pc-un-wpp', targetType: 'stock', targetId: 'population' },
    ],
    graph: {
      nodes: {
        population: { x: 297.4706093880354, y: -56.96134493911876 },
        resource_base: { x: 339.6898194732877, y: -220.70751576525097 },
        net_growth: { x: 700.1052616886165, y: -60.076611106360815 },
        resource_consumption: { x: 546.7218447994107, y: -367.72749603608804 },
        fractional_net_growth_rate: { x: 723.1350929605716, y: 83.41407775741493 },
        ratio_population_carrying: { x: 67.49034821161412, y: -70.9452114872802 },
        adequacy_ecosystem: { x: -138.42213463535188, y: 18.837866455478533 },
        carrying_capacity: { x: -279.28207322426647, y: -285.6396289288856 },
        ratio_resource_base: { x: 64.39446749387722, y: -405.80244170320657 },
        desired_consumption_per_person: { x: -70.29068831755367, y: -564.1078135485157 },
        baseline_fractional_growth_rate: { x: 542.9947727938106, y: 152.14149295944213 },
        initial_resource_base: { x: 236.80814467924776, y: -369.2471015318796 },
        baseline_annual_consumption: { x: 197.21163121333672, y: -537.8992745506507 },
        desired_years_of_resources: { x: 39.01873551217161, y: -302.82363259756517 },
        initial_population: { x: 298.516636971488, y: 153.47885217152407 },
        effect_of_resources: { x: 393.45557583702987, y: -521.1868832109601 },
        effect_of_depletion: { x: -279.28207322426647, y: -440 },
      },
      structureNodes: {
        population: { x: 285.5, y: 45.5 },
        resource_base: { x: 123, y: -170.5 },
        net_growth: { x: -27.5, y: 25 },
        resource_consumption: { x: 357, y: -176.5 },
      },
      subModelLayout: { pop: { collapsed: false }, resources: { collapsed: false } },
      edges: [],
    },
    experimentDefaults: { startTime: 1950, stopTime: 2100, dt: 0.25, timeUnit: 'years', integrationMethod: 'rk4', warmupPeriod: 0, seed: null, stochasticTerms: false, outputVariables: ['population', 'resource_base', 'net_growth', 'carrying_capacity'] },
  },

  {
    id: 'ref-two-segment-customers',
    name: 'Two-Segment Customers',
    tags: ['business', 'exponential growth', 'subscripts', 'tutorial'],
    description: 'A customer base split into East and West. One apply-to-all equation grows both segments; the differences live in subscripted constants, and a single scalar total is computed once with SUM. The template shows the segment pattern the book recommends: one equation, per-segment parameters, a total referenced rather than recomputed, and a conservation check.',
    notes: `## What this example is for

A segmented model should not become one copy of the model per segment. This template shows the pattern:

- **One equation, applied to every element.** \`new_customers = customers * growth_rate\` is written once. East and West use the same equation.
- **Differences are parameters.** \`initial_customers\` and \`growth_rate\` are subscripted constants with one value per region. To change West's growth, change its value — not the equation.
- **The opening balance is a named step.** The stock starts from \`opening_customers\`, a helper auxiliary with its own description, rather than from a bare constant. The starting formula reads as a step, and each step can carry its own description and evidence.
- **The total is computed once.** \`total_customers = SUM(customers)\` is a scalar auxiliary. Reports and goals reference it; no segment equation recomputes the total.
- **The model proves the total.** The Tests tab carries a conservation check, **Total = sum of segments**, and a per-element goal for East. Add a second segment with Details → Subscripts and the editor asks how to seed its values instead of leaving them at 0.
- **Evidence lives with the segment.** The East and West customer series are attached to \`customers[East]\` and \`customers[West]\`, so Run → Fit to data scores each region separately. A whole-variable record on a subscripted variable is reported as ambiguous, not merged.

**How the model works.** Each region's customers grow at a fixed rate on their own base, a single **reinforcing** loop (more customers, more new customers), so both grow exponentially with nothing to slow them. Over 10 years East grows from 1,200 to about 2,670 and West from 800 to about 1,320, a total of about 3,990, so both goals are met.

Try: open Run → Tests to see the conservation check and the per-element goal; change West's \`growth_rate\` in Details; run again. The total and the segment chart move together.`,
    subscriptRanges: [{ id: 'region', name: 'Region', elements: ['East', 'West'] }],
    stocks: [
      {
        id: 'customers',
        name: 'customers',
        units: 'people',
        initialEquation: 'opening_customers',
        subscripts: ['region'],
        nonNegative: true,
        description: 'Customers in each region. The same equation and the same stock definition apply to both.',
      },
    ],
    flows: [
      {
        id: 'new_customers',
        name: 'new_customers',
        units: 'people/year',
        equation: 'customers * growth_rate',
        sourceStockId: null,
        destStockId: 'customers',
        subscripts: ['region'],
        description: 'New customers in each region: the same equation for every element.',
      },
    ],
    auxiliaries: [
      {
        id: 'opening_customers',
        name: 'opening_customers',
        units: 'people',
        equation: 'initial_customers',
        subscripts: ['region'],
        description: 'Named initial step: the customers each region starts with. The stock names this step rather than a bare constant, so the starting formula reads as a described step.',
      },
      {
        id: 'total_customers',
        name: 'total_customers',
        units: 'people',
        equation: 'SUM(customers)',
        description: 'The total, computed once and referenced by the goals and reports. It is not recomputed inside each segment.',
      },
    ],
    constants: [
      {
        id: 'initial_customers',
        name: 'initial_customers',
        units: 'people',
        value: { East: 1200, West: 800 },
        subscripts: ['region'],
        min: 0,
        description: 'Customers at the start, one value per region. This is where a segment difference belongs.',
      },
      {
        id: 'growth_rate',
        name: 'growth_rate',
        units: '1/year',
        value: { East: 0.08, West: 0.05 },
        subscripts: ['region'],
        min: 0,
        max: 0.5,
        displayAsPercent: true,
        description: 'Annual growth rate, one value per region. West grows more slowly than East.',
      },
    ],
    tableFunctions: [],
    causalLinks: [],
    subModels: [],
    referenceModes: [],
    evidence: [
      {
        id: 'ev-east-customers',
        type: 'data',
        description: 'Illustrative East customer counts at the start and every two years, generated from the model\'s own growth rate for this example.',
        source: 'Illustrative data for this template',
        strength: 0.8,
        dateCaptured: '2026-10-01',
        dataPoints: [
          { time: 0, value: 1200 }, { time: 2, value: 1408 }, { time: 4, value: 1653 },
          { time: 6, value: 1939 }, { time: 8, value: 2275 }, { time: 10, value: 2671 },
        ],
      },
      {
        id: 'ev-west-customers',
        type: 'data',
        description: 'Illustrative West customer counts at the start and every two years, generated from the model\'s own growth rate for this example.',
        source: 'Illustrative data for this template',
        strength: 0.7,
        dateCaptured: '2026-10-01',
        dataPoints: [
          { time: 0, value: 800 }, { time: 2, value: 884 }, { time: 4, value: 977 },
          { time: 6, value: 1080 }, { time: 8, value: 1193 }, { time: 10, value: 1319 },
        ],
      },
    ],
    assumptions: [
      { id: 'as-ts-growth', name: 'Constant growth, no churn', text: 'Each region\'s customers grow at a fixed yearly rate (East 8%, West 5%) on their own base. Nobody leaves and there is no market limit, so growth is exponential. The rates are illustrative, not measured.' },
      { id: 'as-ts-start', name: 'Illustrative starting customers', text: 'East starts with 1,200 customers and West with 800. These are teaching values, not real counts.' },
    ],
    backingLinks: [
      { id: 'bl-ts-growth-1', recordType: 'assumption', recordId: 'as-ts-growth', targetType: 'variable', targetId: 'growth_rate' },
      { id: 'bl-ts-growth-2', recordType: 'assumption', recordId: 'as-ts-growth', targetType: 'flow', targetId: 'new_customers' },
      { id: 'bl-ts-start-3', recordType: 'assumption', recordId: 'as-ts-start', targetType: 'variable', targetId: 'initial_customers' },
      { id: 'bl-ts-start-4', recordType: 'assumption', recordId: 'as-ts-start', targetType: 'variable', targetId: 'opening_customers' },
      { id: 'bl-east-customers', recordType: 'evidence', recordId: 'ev-east-customers', targetType: 'stock', targetId: 'customers', element: 'East' },
      { id: 'bl-west-customers', recordType: 'evidence', recordId: 'ev-west-customers', targetType: 'stock', targetId: 'customers', element: 'West' },
    ],
    goals: [
      {
        id: 'goal-east-customers',
        label: 'East reaches 2,500 customers',
        variableId: 'customers',
        element: 'East',
        metric: 'stock final value',
        operator: '>=',
        target: 2500,
      },
      {
        id: 'goal-total-customers',
        label: 'Total reaches 3,500 customers',
        variableId: 'total_customers',
        metric: 'auxiliary final',
        operator: '>=',
        target: 3500,
      },
    ],
    tests: [
      {
        id: 'check-total-customers',
        kind: 'balance',
        label: 'Total = sum of segments',
        left: { variableId: 'total_customers' },
        right: { sumOf: 'customers' },
        tolerance: 0.5,
        toleranceMode: 'absolute',
        at: 'every',
      },
    ],
    graph: { nodes: {}, edges: [] },
    outputGroups: [
      { id: 'grp-customers', name: 'Customers', variableIds: ['customers', 'total_customers'] },
      { id: 'grp-growth', name: 'Growth', variableIds: ['new_customers'] },
    ],
    experimentDefaults: {
      stopTime: 10,
      dt: 0.25,
      integrationMethod: 'rk4',
      timeUnit: 'years',
      warmupPeriod: 0,
      seed: null,
      stochasticTerms: false,
      outputVariables: ['customers', 'total_customers', 'new_customers'],
    },
  },
];
