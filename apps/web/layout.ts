import {
  suits,
  face,
  lane,
  weight,
  type Cards,
  type Major,
} from '../../packages/cards/index.ts'
export function sortedHand(hand: Cards, major: Major) {
  const order = [...suits, 'M']
  return [...hand].sort((a, b) => {
    const left = face(a),
      right = face(b)
    return (
      order.indexOf(lane(left, major)) - order.indexOf(lane(right, major)) ||
      weight(right, major) - weight(left, major) ||
      order.indexOf(left[0]) - order.indexOf(right[0]) ||
      a.localeCompare(b)
    )
  })
}
export function divide(hand: Cards, two: boolean) {
  if (!two || hand.length < 2) return [hand]
  let cut = Math.ceil(hand.length / 2)
  if (cut > 1 && face(hand[cut - 1]) === face(hand[cut])) cut--
  return [hand.slice(0, cut), hand.slice(cut)]
}
export function position(index: number, mine: number, size: number) {
  const offset = (index + size - mine) % size
  return (
    size === 5
      ? ['south', 'right', 'upperRight', 'upperLeft', 'left']
      : ['south', 'right', 'top', 'left']
  )[offset]
}
