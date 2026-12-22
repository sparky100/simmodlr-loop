// The complete example model handed to an external AI assistant by the MCP's
// loop_get_format tool (mcp/src/tools.js), as the "basic" example.
//
// It is deliberately NOT one of the app's Templates (src/data/referenceModels.js):
// it is a teaching model, and its job is to demonstrate the habits the
// generation prompt asks for rather than to be a canonical reference. Those
// habits are:
//
//   - a formula that would nest is written as named steps instead
//     ("Blended energy" -> "Energy cost" -> "Volume after losses" -> "Unit rate"), which is
//     the shape the CRITICAL RULES section of buildAIDesignerPrompt describes;
//   - every variable carries a one-line identity description;
//   - outputs are grouped into named sections a reader can scan.
//
// A test (tests/mcp/loopMcpTools.test.js) checks that this model validates,
// runs, stays inside the formula budget its own prompt sets, and describes
// every variable — so the example cannot teach a shape it would also warn
// about.
//
// Units use "£" rather than a spelled-out currency symbol on purpose: it is
// the spelling Loop's own Data table and model documentation display, and
// an unregistered symbol degrades to the symbolic units check rather than
// producing a false dimension error.

export const promptExampleModel = {
  name: 'Electricity tariff',
  description:
    'A domestic electricity tariff priced from a forward curve: the unit rate is built from named parts — consumption, forward price, load shape, energy cost and network losses — and the resulting rate decides how attractive the tariff is against the market, which in turn drives accounts won and lost. Demonstrates decomposed formulas, described variables and named output sections.',
  notes: '# Exploring a tariff\n\nHow might the price offered to customers affect the size and margin of a supplier? This teaching model connects a simplified tariff calculation to customers joining and leaving.\n\nRun the baseline, then compare "More customers leaving". Look at customers, unit rate and annual margin together. The saved scenario changes one assumption; it does not predict what customers will do.\n\nAll inputs and the forward curve are illustrative. No market data has been supplied. Check the assumptions before using this structure for a business decision.',
  scenarios: [{ name: 'More customers leaving', description: 'Increase the assumed monthly leaving rate to 2% and compare customers and annual margin with the baseline.', overrides: { co_churn_rate: 0.02 } }],
  stocks: [
    {
      id: 'st_customers',
      name: 'Customers',
      units: 'accounts',
      initialEquation: '"Initial customers"',
      nonNegative: true,
      description: 'The accounts on the tariff, and the base the unit rate is spread over.',
      subModelId: 'sm_customers',
    },
  ],
  flows: [
    {
      id: 'fl_acquisitions',
      name: 'Acquisitions',
      units: 'accounts/month',
      equation: 'Customers * "Acquisition rate" * "Price attractiveness"',
      sourceStockId: null,
      destStockId: 'st_customers',
      description: 'Accounts won each month — helped when the rate undercuts what customers would otherwise pay.',
      subModelId: 'sm_customers',
    },
    {
      id: 'fl_churn',
      name: 'Churn',
      units: 'accounts/month',
      equation: 'Customers * "Churn rate"',
      sourceStockId: 'st_customers',
      destStockId: null,
      description: 'Accounts lost each month to switching or moving house.',
      subModelId: 'sm_customers',
    },
  ],
  auxiliaries: [
    {
      id: 'aux_blended_kwh',
      name: 'Blended energy',
      units: 'kWh/year',
      equation: 'Customers * "Customer shape"',
      description: 'The electricity the accounts use in a year, before network losses are added.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'aux_fwd_curve_price',
      name: 'Forward price',
      units: '£/kWh',
      equation: 'LOOKUP("Forward curve", TIME)',
      description: 'The traded forward price for this month of delivery.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'aux_load_shape_ratio',
      name: 'Load shape ratio',
      units: 'fraction',
      equation: 'XIDZ("Customer shape", "Base shape", 1)',
      description: "How this customer's consumption compares with the base shape the published price assumes.",
      subModelId: 'sm_pricing',
    },
    {
      id: 'aux_energy_cost',
      name: 'Energy cost',
      units: '£/year',
      equation: '"Blended energy" * "Forward price" * "Load shape ratio"',
      description: 'What the energy itself costs for the year, before losses and capacity.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'aux_grossed_up_volume',
      name: 'Volume after losses',
      units: 'kWh/year',
      equation: '"Blended energy" * (1 - "Loss factor")',
      description: 'The electricity that has to be bought to cover what the accounts use, once network losses are added.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'aux_billable_volume',
      name: 'Billable volume',
      units: 'kWh/year',
      equation: 'MAX("Volume after losses", "Volume floor")',
      description: 'The volume the rate is spread over, never below a token floor so the rate stays defined with no accounts.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'aux_unit_rate',
      name: 'Unit rate',
      units: '£/kWh',
      equation: '("Energy cost" + "Capacity cost") / "Billable volume"',
      description: 'The price charged per unit of energy: energy and capacity, spread over the volume bought.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'aux_unit_margin',
      name: 'Unit margin',
      units: '£/kWh',
      equation: '"Unit rate" - "Unit cost"',
      description: 'What the tariff keeps per unit after paying for the energy itself.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'aux_annual_margin',
      name: 'Annual margin',
      units: '£/year',
      equation: '"Unit margin" * "Blended energy"',
      description: 'The margin the whole book earns in a year.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'aux_compared_rate',
      name: 'Compared rate',
      units: '£/kWh',
      equation: 'MAX("Unit rate", "Rate floor")',
      description: 'The unit rate customers compare with the market, never below a small floor so the comparison cannot explode.',
      subModelId: 'sm_customers',
    },
    {
      id: 'aux_price_attractiveness',
      name: 'Price attractiveness',
      units: 'fraction',
      equation: 'MIN("Target rate" / "Compared rate", "Max price attractiveness")',
      description: 'How the tariff looks against the market price: 1 is level with it, above 1 is cheaper for the customer.',
      subModelId: 'sm_customers',
    },
  ],
  constants: [
    {
      id: 'co_initial_customers',
      name: 'Initial customers',
      units: 'accounts',
      value: 40000,
      description: 'Accounts on the tariff when the simulation starts.',
      subModelId: 'sm_customers',
    },
    {
      id: 'co_customer_shape',
      name: 'Customer shape',
      units: 'kWh/account/year',
      value: 3500,
      description: 'The average annual consumption of one account on this tariff.',
      subModelId: 'sm_customers',
    },
    {
      id: 'co_base_shape',
      name: 'Base shape',
      units: 'kWh/account/year',
      value: 3200,
      description: 'The consumption per account the published price is quoted against.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'co_capacity_cost',
      name: 'Capacity cost',
      units: '£/year',
      value: 4200000,
      min: 0,
      max: 10000000,
      description: 'The annual cost of holding capacity, recovered through the unit rate.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'co_loss_factor',
      name: 'Loss factor',
      units: 'fraction',
      value: 0.06,
      min: 0,
      max: 0.3,
      description: 'The share of electricity lost in transmission and distribution.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'co_unit_cost',
      name: 'Unit cost',
      units: '£/kWh',
      value: 0.085,
      min: 0,
      max: 0.3,
      description: 'The wholesale cost of the energy itself, per unit.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'co_volume_floor',
      name: 'Volume floor',
      units: 'kWh/year',
      value: 1,
      description: 'A token volume that keeps the unit rate defined when there are no accounts.',
      subModelId: 'sm_pricing',
    },
    {
      id: 'co_rate_floor',
      name: 'Rate floor',
      units: '£/kWh',
      value: 0.01,
      description: 'The lowest rate customers compare against, so a near-zero rate cannot make the comparison explode.',
      subModelId: 'sm_customers',
    },
    {
      id: 'co_target_rate',
      name: 'Target rate',
      units: '£/kWh',
      value: 0.24,
      min: 0.05,
      max: 0.6,
      description: 'The market price customers compare this tariff with.',
      subModelId: 'sm_customers',
    },
    {
      id: 'co_max_price_attractiveness',
      name: 'Max price attractiveness',
      units: 'fraction',
      value: 1.5,
      min: 1,
      max: 3,
      description: 'A ceiling on how much a cheap rate can accelerate accounts won, so growth cannot run away.',
      subModelId: 'sm_customers',
    },
    {
      id: 'co_acquisition_rate',
      name: 'Acquisition rate',
      units: 'fraction/month',
      value: 0.02,
      min: 0,
      max: 0.1,
      description: 'The share of customers who would join each month at a rate level with the market.',
      subModelId: 'sm_customers',
    },
    {
      id: 'co_churn_rate',
      name: 'Churn rate',
      units: 'fraction/month',
      value: 0.015,
      min: 0,
      max: 0.1,
      description: 'The share of customers who leave each month regardless of price.',
      subModelId: 'sm_customers',
    },
  ],
  subscriptRanges: [],
  tableFunctions: [
    {
      id: 'tf_forward_curve',
      name: 'Forward curve',
      inputVariableId: null,
      outputUnits: '£/kWh',
      interpolation: 'linear',
      extrapolation: 'clamp',
      description: 'The forward price for each month of delivery, as the market saw it at the start of the run.',
      xyData: [
        { x: 0, y: 0.09 },
        { x: 24, y: 0.11 },
        { x: 48, y: 0.13 },
        { x: 72, y: 0.12 },
        { x: 96, y: 0.1 },
      ],
    },
  ],
  causalLinks: [
    { id: 'cl_1', fromId: 'st_customers', toId: 'fl_churn', polarity: '+' },
    { id: 'cl_2', fromId: 'st_customers', toId: 'fl_acquisitions', polarity: '+' },
    { id: 'cl_3', fromId: 'aux_price_attractiveness', toId: 'fl_acquisitions', polarity: '+' },
    { id: 'cl_4', fromId: 'st_customers', toId: 'aux_blended_kwh', polarity: '+' },
    { id: 'cl_5', fromId: 'aux_blended_kwh', toId: 'aux_energy_cost', polarity: '+' },
    { id: 'cl_6', fromId: 'aux_fwd_curve_price', toId: 'aux_energy_cost', polarity: '+' },
    { id: 'cl_7', fromId: 'aux_load_shape_ratio', toId: 'aux_energy_cost', polarity: '+' },
    { id: 'cl_8', fromId: 'aux_blended_kwh', toId: 'aux_grossed_up_volume', polarity: '+' },
    { id: 'cl_9', fromId: 'aux_grossed_up_volume', toId: 'aux_billable_volume', polarity: '+' },
    { id: 'cl_10', fromId: 'aux_energy_cost', toId: 'aux_unit_rate', polarity: '+' },
    { id: 'cl_11', fromId: 'aux_billable_volume', toId: 'aux_unit_rate', polarity: '-' },
    { id: 'cl_12', fromId: 'aux_unit_rate', toId: 'aux_unit_margin', polarity: '+' },
    { id: 'cl_13', fromId: 'aux_unit_margin', toId: 'aux_annual_margin', polarity: '+' },
    { id: 'cl_14', fromId: 'aux_blended_kwh', toId: 'aux_annual_margin', polarity: 'unknown' },
    { id: 'cl_15', fromId: 'aux_unit_rate', toId: 'aux_compared_rate', polarity: '+' },
    { id: 'cl_16', fromId: 'aux_compared_rate', toId: 'aux_price_attractiveness', polarity: '-' },
  ],
  goals: [
    { id: 'goal_customers_grow', label: 'Customers end above the starting base', variableId: 'st_customers', metric: 'stock final value', operator: '>=', target: 40000 },
  ],
  tests: [
    { id: 'test_customers_balance', label: 'Customers equal the starting base plus accounts won minus lost', kind: 'stock_balance', variableId: 'st_customers', at: 'end', tolerance: 0.001, toleranceMode: 'percent' },
  ],
  evidence: [],
  assumptions: [{ id: 'as_illustrative_inputs', name: 'Illustrative tariff inputs', text: 'The starting account count, consumption and load shape, prices, costs, and joining/leaving rates are chosen to teach the calculation, not estimated from a supplier or market dataset. The forward curve is also invented for this example. Replace these provisional inputs with sourced values and test plausible ranges before drawing business conclusions.', contested: true, confidence: 'low' },
    { id: 'as_account_flows', name: 'Accounts join and leave in proportion', text: 'Accounts join and leave at a fixed share of the current base each month, with joining scaled by price attractiveness. Real switching also depends on contract end dates, marketing and seasons; this keeps the loop simple enough to read.', contested: false, confidence: 'medium' },
    { id: 'as_price_response', name: 'Customers compare one market rate', text: 'Customers respond to the ratio of a single market rate to this tariff\'s unit rate, capped so growth cannot run away. Real customers differ in how closely they shop around, so the response curve should be calibrated before use.', contested: false, confidence: 'low' },
    { id: 'as_volume_scaling', name: 'Every account uses the same volume', text: 'Each account uses the same average volume, so volume, energy cost and the volume the rate is spread over all scale with the number of accounts. Mix changes between large and small customers are left out.', contested: false, confidence: 'medium' }],
  backingLinks: [],
  referenceModes: [],
  subModels: [
    { id: 'sm_customers', name: 'Customers', color: '#3b82f6', headlineVariableId: 'st_customers' },
    { id: 'sm_pricing', name: 'Pricing', color: '#10b981', headlineVariableId: 'aux_unit_rate' },
  ],
  outputGroups: [
    { id: 'grp_customers', name: 'Customers', variableIds: ['st_customers', 'fl_acquisitions', 'fl_churn'] },
    { id: 'grp_pricing', name: 'Pricing', variableIds: ['aux_unit_rate', 'aux_energy_cost', 'aux_fwd_curve_price', 'aux_load_shape_ratio'] },
    { id: 'grp_margin', name: 'Margin', variableIds: ['aux_annual_margin', 'aux_unit_margin'] },
  ],
  experimentDefaults: {
    startTime: 0,
    stopTime: 120,
    dt: 1,
    integrationMethod: 'rk4',
    timeUnit: 'months',
    outputVariables: [
      'st_customers',
      'aux_unit_rate',
      'aux_energy_cost',
      'aux_annual_margin',
      'aux_fwd_curve_price',
    ],
    hiddenSliderParams: [],
  },
  graph: { nodes: {}, edges: [] },
};

// One shared basis for these inputs, with explicit links rather than an
// unattached disclaimer or fabricated market evidence.
promptExampleModel.backingLinks = [
  ...promptExampleModel.constants.map(v => ({ id: `bl_${v.id}`, recordType: 'assumption', recordId: 'as_illustrative_inputs', targetType: 'variable', targetId: v.id })),
  { id: 'bl_curve', recordType: 'assumption', recordId: 'as_illustrative_inputs', targetType: 'variable', targetId: 'aux_fwd_curve_price' },
  // The structural premises behind the feedback loops, linked to the arrows
  // they justify so a loop does not rest on an unexplained link.
  ...[['__pipe__fl_acquisitions__out', 'as_account_flows'], ['__pipe__fl_churn__feedback', 'as_account_flows'], ['cl_1', 'as_account_flows'], ['cl_2', 'as_account_flows'], ['cl_3', 'as_account_flows'],
    ['cl_15', 'as_price_response'], ['cl_16', 'as_price_response'],
    ['cl_4', 'as_volume_scaling'], ['cl_5', 'as_volume_scaling'], ['cl_8', 'as_volume_scaling'], ['cl_9', 'as_volume_scaling'], ['cl_10', 'as_volume_scaling'], ['cl_11', 'as_volume_scaling']]
    .map(([link, record]) => ({ id: `bl_${link}`, recordType: 'assumption', recordId: record, targetType: 'causal_link', targetId: link })),
];

export default promptExampleModel;
