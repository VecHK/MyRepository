import {
  RANK_VALUES,
  isRankValue,
  type RankValue,
} from './query'
import './index.scss'

export function RankQueryBar({
  rank,
  on_change,
}: {
  rank: RankValue
  on_change: (rank: RankValue) => void
}) {
  return (
    <div className="rank-query-bar">
      <span className="rank-query-context">依作者 Rank 查询</span>
      <label className="rank-query-condition">
        <span>rank=</span>
        <select
          value={rank}
          onChange={event => {
            if (isRankValue(event.target.value)) {
              on_change(event.target.value)
            }
          }}
        >
          {RANK_VALUES.map(value => (
            <option key={value} value={value}>{value}</option>
          ))}
        </select>
      </label>
    </div>
  )
}
