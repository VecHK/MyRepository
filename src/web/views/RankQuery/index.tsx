import MenuSelect from '../../components/Menu/MenuSelect'
import { RANK_VALUES, type RankValue } from './query'
import './index.scss'

const rankOptions = RANK_VALUES.map(value => ({ value, label: value }))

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
        <MenuSelect label="作者 Rank" value={rank} options={rankOptions} onChange={on_change} />
      </label>
    </div>
  )
}
