/** How one ordered item's size and colour are shown. A colourless item shows its size only: never "null", "undefined" or an empty colour. */
export function variantLabel(item: { color: string | null | undefined; size: string }): string {
  return item.color ? `${item.color} / ${item.size}` : item.size;
}

/** A React key for one order line. Uses the colour part as an empty string when there is no colour (never the text "null"). */
export function orderLineKey(item: { productId: string; size: string; color: string | null | undefined }, index: number): string {
  return `${item.productId}-${item.size}-${item.color ?? ''}-${index}`;
}
