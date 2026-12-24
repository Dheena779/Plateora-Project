export const SERVICE_TEMPLATES = [
  {id: "kitchen", label: "Table service (KOT)", description: "Dine-in goes to the kitchen and is settled at the table after service. Takeaway uses counter collection."},
  {id: "food-court", label: "Food court (receipt + token)", description: "Dine-in and takeaway pay first and collect at the counter. Dine-in is plated and takeaway is packed."},
  {id: "both", label: "Table service + counter pickup", description: "Staff choose table service or counter pickup for each dine-in order. Takeaway uses counter collection."},
];

export const SERVICE_WORKFLOWS = [...SERVICE_TEMPLATES.map(template => template.id), "counter"];

export const usesCounterPickup = workflow => workflow === "food-court" || workflow === "counter";
