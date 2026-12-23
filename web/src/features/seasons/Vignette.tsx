import type { ReactNode } from 'react'
import type { Scene } from './calendar'
import './seasons.css'

/** The scenes that stand on the masthead's rule: 240 x 40, ground at y = 40, the main subject on
 *  the right so a narrow place can crop the left. Mid tones read on paper and on the dark theme;
 *  the neutrals are the page's own. */
const INK = 'var(--soft)'
const SNOW = 'var(--season-snow)'
const FIR = '#4f7d63'
const FIR_DEEP = '#3f6a55'
const BARK = '#8a6a50'
const RED = '#c2452d'
const GOLD = '#dba535'

type At = { x: number; y?: number; s?: number }
const at = ({ x, y = 40, s = 1 }: At) => `translate(${x} ${y}) scale(${s})`

/** A soft hill from `x` to `x + w`, `h` high. */
const Hill = ({ x, w, h, fill }: { x: number; w: number; h: number; fill: string }) => (
  <path
    d={`M${x} 40C${x + w * 0.25} ${40 - h} ${x + w * 0.7} ${40 - h * 1.25} ${x + w} 40Z`}
    fill={fill}
  />
)

const Fir = ({ snow, lit, ...p }: At & { snow?: boolean; lit?: boolean }) => (
  <g transform={at(p)}>
    <rect x="-1.2" y="-5" width="2.4" height="5" fill={BARK} />
    <path
      d="M0 -30L6 -20H3.5L8.5 -12H5L10.5 -4H-10.5L-5 -12H-8.5L-3.5 -20H-6Z"
      fill={snow ? FIR_DEEP : FIR}
    />
    {snow && (
      <path
        d="M0 -30L4 -23.4Q1.5 -21.6 0 -23.2Q-1.5 -21.6 -4 -23.4ZM-3.9 -19.4L-7.3 -13.9Q-4 -12.6 -2.6 -14.6ZM4.4 -11.1L9 -6.2Q5.6 -5 3.4 -7.4Z"
        fill={SNOW}
      />
    )}
    {lit && (
      <>
        <path
          d="M-3.2 -21Q1 -18.6 4.6 -20.2M-6 -12.6Q0 -9.4 6.8 -12.2M-8 -5.6Q0 -2.8 8.4 -5.8"
          fill="none"
          stroke={GOLD}
          strokeWidth=".7"
        />
        <g className="season-glow">
          <circle cx="-1" cy="-20" r="1.1" fill={RED} />
          <circle cx="3.6" cy="-11" r="1.1" fill={GOLD} />
          <circle cx="-5" cy="-4.8" r="1.1" fill={GOLD} />
        </g>
        <g className="season-glow season-late">
          <circle cx="-3.4" cy="-11.2" r="1.1" fill={GOLD} />
          <circle cx="1" cy="-3.6" r="1.1" fill={RED} />
          <circle cx="6" cy="-4.8" r="1.1" fill="#5b8fd0" />
        </g>
        <path
          d="M0 -36L1.3 -32.8L4.6 -32.6L2.1 -30.5L2.9 -27.3L0 -29.1L-2.9 -27.3L-2.1 -30.5L-4.6 -32.6L-1.3 -32.8Z"
          fill={GOLD}
        />
      </>
    )}
  </g>
)

const House = ({ snow, ...p }: At & { snow?: boolean }) => (
  <g transform={at(p)}>
    <path d="M5 -18V-24H8.5V-15Z" fill={BARK} />
    <rect x="-11" y="-12" width="22" height="12" fill="#a65f45" />
    <path d="M-14 -11L0 -22L14 -11Z" fill={snow ? SNOW : '#7a4636'} />
    <rect x="-2" y="-7.5" width="4.4" height="7.5" fill="#5d3a2e" />
    <g className="season-glow" fill="#f5c766">
      <rect x="-8.4" y="-8.6" width="4" height="4" />
      <rect x="5" y="-8.6" width="4" height="4" />
    </g>
    <path
      className="season-smoke"
      d="M6.7 -25.5q-2.4 -2.4 0 -4.4t0 -4.4"
      fill="none"
      stroke={INK}
      strokeWidth=".9"
      strokeLinecap="round"
      opacity=".6"
    />
  </g>
)

/** A bare tree in ink: branches only, or a crown of round tufts in `leaves`. */
const Tree = ({ leaves, ...p }: At & { leaves?: string[] }) => (
  <g transform={at(p)}>
    <path
      d="M0 0V-13M0 -7L-6 -15M0 -10L6 -18M-3.4 -11.6L-3.2 -18M0 -13L-1 -23M3.4 -14.6L9 -16"
      fill="none"
      stroke={BARK}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    {leaves?.map((fill, i) => {
      const [cx, cy, r] = [
        [-6, -17, 5.6],
        [6.6, -18.6, 5.8],
        [0, -24, 6.4],
        [-0.6, -16.6, 5],
      ][i]
      return <circle key={i} cx={cx} cy={cy} r={r} fill={fill} opacity=".92" />
    })}
  </g>
)

const Blossom = ({
  fill = '#e8718f',
  eye = '#b23a5c',
  ...p
}: At & { fill?: string; eye?: string }) => (
  <g transform={at(p)}>
    {[0, 72, 144, 216, 288].map((a) => (
      <ellipse key={a} cy="-2.1" rx="1.5" ry="1.9" transform={`rotate(${a})`} fill={fill} />
    ))}
    <circle r=".85" fill={eye} />
  </g>
)

/** A round silk lantern on its cord, swinging from where the cord is tied. */
const Lantern = ({ late, drop, ...p }: At & { late?: boolean; drop: number }) => (
  <g transform={at(p)}>
    <g className={late ? 'season-swing season-late' : 'season-swing'}>
      <path
        d={`M0 0V${drop}M0 ${drop + 10}V${drop + 17}M-1.3 ${drop + 12}V${drop + 16}M1.3 ${drop + 12}V${drop + 16}`}
        stroke={GOLD}
        strokeWidth=".8"
      />
      <ellipse cy={drop + 5} rx="6.6" ry="5.2" fill={RED} />
      <path
        d={`M0 ${drop}V${drop + 10}M-3.2 ${drop + 0.8}Q-5 ${drop + 5} -3.2 ${drop + 9.2}M3.2 ${drop + 0.8}Q5 ${drop + 5} 3.2 ${drop + 9.2}`}
        fill="none"
        stroke="#e98b5e"
        strokeWidth=".6"
      />
      <path d={`M-2.6 ${drop}H2.6M-2.6 ${drop + 10}H2.6`} stroke={GOLD} strokeWidth="1.5" />
    </g>
  </g>
)

const Tulip = ({ fill, ...p }: At & { fill: string }) => (
  <g transform={at(p)}>
    <path
      d="M0 0V-9M0 -1Q-4 -3 -4.6 -7M0 -1Q3.6 -2.6 4.2 -6"
      fill="none"
      stroke={FIR}
      strokeWidth="1.2"
      strokeLinecap="round"
    />
    <path
      d="M-3 -14.6L-1.4 -12.6L0 -15.4L1.4 -12.6L3 -14.6V-10.4Q2.6 -8 0 -8T-3 -10.4Z"
      fill={fill}
    />
  </g>
)

const Egg = ({
  fill,
  band,
  tilt = 0,
  ...p
}: At & { fill: string; band: string; tilt?: number }) => (
  <g transform={`${at(p)} rotate(${tilt})`}>
    <path
      d="M0 -13C3.6 -13 5.4 -8 5.4 -4.8A5.4 4.8 0 0 1 -5.4 -4.8C-5.4 -8 -3.6 -13 0 -13Z"
      fill={fill}
    />
    <path
      d="M-5.1 -6.6L-3.4 -8.2L-1.7 -6.6L0 -8.2L1.7 -6.6L3.4 -8.2L5.1 -6.6M-5.2 -3.8H5.2"
      fill="none"
      stroke={band}
      strokeWidth="1"
    />
  </g>
)

const Swallow = (p: At) => (
  <path
    transform={at(p)}
    d="M-7 -3Q-3 -4 0 0Q3 -5 8 -4Q3.6 -2 1.6 1.6L-2.6 3.6L-1 1Q-3 -1.4 -7 -3Z"
    fill={INK}
  />
)

const Burst = ({ fill, late, ...p }: At & { fill: string; late?: boolean }) => (
  <g transform={at(p)}>
    <g
      className={late ? 'season-burst season-late' : 'season-burst'}
      stroke={fill}
      strokeLinecap="round"
      strokeWidth="1.1"
    >
      {Array.from({ length: 12 }, (_, i) => (
        <path key={i} d={i % 2 ? 'M0 -3.4V-6.4' : 'M0 -4V-10'} transform={`rotate(${i * 30})`} />
      ))}
    </g>
  </g>
)

const ORANGES = ['#d99632', '#c8642b', '#b8512f', '#e0ab45']

const ART: Record<Scene, ReactNode> = {
  winter: (
    <>
      <circle cx="150" cy="11" r="5.6" fill="#d5cdb9" />
      <Hill x={-20} w={150} h={11} fill="var(--season-snow-far)" />
      <Hill x={96} w={170} h={14} fill="var(--season-snow-far)" />
      <Tree x={34} s={0.95} />
      <Fir x={72} s={0.72} y={37} snow />
      <Fir x={90} s={0.95} y={39} snow />
      <Tree x={128} s={0.75} y={36} />
      <House x={170} s={0.95} y={36} snow />
      <Fir x={200} s={1.05} y={39} snow />
      <Fir x={220} s={0.75} y={38} snow />
      <path d="M0 40Q40 34.5 84 38T170 37T240 36.5V40Z" fill={SNOW} />
    </>
  ),
  christmas: (
    <>
      <Hill x={-10} w={140} h={9} fill="var(--season-snow-far)" />
      <Hill x={100} w={160} h={11} fill="var(--season-snow-far)" />
      <Fir x={24} s={0.8} y={38} snow />
      <House x={62} s={0.92} y={38} snow />
      <Fir x={98} s={0.66} y={38} snow />
      <House x={132} s={0.8} y={38} snow />
      <Fir x={206} s={1.05} y={39} lit />
      <g>
        <rect x="222" y="31" width="9" height="8" fill={RED} />
        <path d="M226.5 31V39M222 34.4H231" stroke={GOLD} strokeWidth="1.3" />
        <rect x="181" y="33" width="8" height="6" fill="#4d78c9" />
        <path d="M185 33V39" stroke={SNOW} strokeWidth="1.3" />
      </g>
      <g transform="translate(162 39)">
        <circle cy="-4.6" r="5" fill={SNOW} />
        <circle cy="-12" r="3.6" fill={SNOW} />
        <path d="M-3.2 -9.4Q0 -7.6 3.2 -9.4L4.4 -5.6" fill="none" stroke={RED} strokeWidth="1.7" />
        <path d="M-3 -14.8H3M-1.9 -15H1.9V-18.4H-1.9Z" fill={INK} stroke={INK} strokeWidth=".9" />
        <circle cx="-1.2" cy="-12.6" r=".5" fill="#22201b" />
        <circle cx="1.2" cy="-12.6" r=".5" fill="#22201b" />
      </g>
      <path d="M0 40Q50 35.5 100 38.4T240 37V40Z" fill={SNOW} />
    </>
  ),
  newyear: (
    <>
      <Burst x={56} y={12} s={0.9} fill={RED} late />
      <Burst x={118} y={13} s={1.05} fill={GOLD} />
      <Burst x={182} y={12} s={1.1} fill="#5b86d6" late />
      <Burst x={220} y={15} s={0.8} fill="#2f9a83" />
      <g fill={INK} opacity=".55">
        <path d="M0 40V31H14V27H26V33H38V29L46 24L54 29V34H70V30H84V26H88V22H90V26H94V36H108V31H124V40Z" />
        <path d="M120 40V33H134V28H148V34H160V30L167 24L174 30V35H190V31H204V27H216V33H228V29H240V40Z" />
      </g>
      <g className="season-glow" fill="#f0c25a">
        <path d="M17 30H19V32H17ZM44 31H46V33H44ZM76 33H78V35H76ZM139 31H141V33H139ZM166 32H168V34H166ZM208 30H210V32H208ZM232 32H234V34H232Z" />
      </g>
    </>
  ),
  tet: (
    <>
      <g transform="translate(26 40)">
        <path d="M-7 -8H7L5 0H-5Z" fill="#4d78a8" />
        <path d="M0 -8V-16" stroke={BARK} strokeWidth="1.8" />
        <path d="M0 -37C10 -30 13 -21 10 -14Q0 -9 -10 -14C-13 -21 -10 -30 0 -37Z" fill={FIR} />
        <g fill="#eb9430">
          <circle cx="-5" cy="-19" r="1.9" />
          <circle cx="4.6" cy="-16.4" r="1.9" />
          <circle cx="0" cy="-23" r="1.9" />
          <circle cx="6" cy="-23.6" r="1.9" />
          <circle cx="-4" cy="-28" r="1.8" />
          <circle cx="2.4" cy="-30" r="1.7" />
          <circle cx="-7.4" cy="-14.6" r="1.7" />
        </g>
      </g>
      <g transform="translate(56 40)">
        <rect x="-8" y="-13" width="16" height="13" rx="1.4" fill="#5c8a4e" />
        <path d="M-2.6 -13V0M2.6 -13V0M-8 -8.7H8M-8 -4.3H8" stroke="#e3d49a" strokeWidth=".9" />
        <g transform="translate(15 0) rotate(9)">
          <rect x="-4" y="-13" width="8" height="12.6" rx=".8" fill={RED} />
          <path d="M-4 -9.4Q0 -6.6 4 -9.4" fill="none" stroke={GOLD} strokeWidth=".9" />
          <circle cy="-5" r="1.5" fill={GOLD} />
        </g>
      </g>
      <path
        d="M240 34C222 32 212 22 196 19S166 12 150 14S118 7 100 8M206 22Q202 30 192 33M178 15Q172 6 164 4M150 14Q140 19 132 24M222 30Q226 18 222 9M128 9.4Q120 14 112 16"
        fill="none"
        stroke={BARK}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <Lantern x={137} y={9} drop={4} />
      <Lantern x={171} y={13.4} drop={3} s={0.9} late />
      <Blossom x={100} y={8} />
      <Blossom x={112} y={16} s={0.9} fill="#f09db2" />
      <Blossom x={122} y={8} s={0.75} fill="#f09db2" />
      <Blossom x={150} y={13} s={1.1} />
      <Blossom x={164} y={4.6} />
      <Blossom x={184} y={16} s={1.15} fill="#f09db2" />
      <Blossom x={192} y={33} s={1.1} />
      <Blossom x={199} y={19} s={1.2} />
      <Blossom x={204} y={28} s={0.8} fill="#f09db2" />
      <Blossom x={214} y={26} />
      <Blossom x={222} y={9} s={1.2} />
      <Blossom x={225} y={19} s={0.9} fill="#f09db2" />
      <Blossom x={233} y={33} s={1.2} />
    </>
  ),
  spring: (
    <>
      <Hill x={-20} w={160} h={10} fill="#a9c39a" />
      <Hill x={100} w={170} h={12} fill="#93b487" />
      <Tree x={196} s={1.05} y={34} leaves={['#eba4b8', '#e58ea7', '#f3c1cd', '#eeb1c1']} />
      <Tree x={226} s={0.7} y={35} leaves={['#f3c1cd', '#eba4b8', '#e58ea7', '#eeb1c1']} />
      <Tree x={48} s={0.72} y={35} leaves={['#8fb67c', '#7da76d', '#a4c68f', '#8fb67c']} />
      <g className="season-glide">
        <Swallow x={96} y={12} />
        <Swallow x={120} y={19} s={0.65} />
      </g>
      <Tulip x={100} s={0.9} y={39} fill="#dc6d6a" />
      <Tulip x={112} s={0.75} y={39} fill={GOLD} />
      <Tulip x={136} s={0.95} y={39} fill="#c77bb4" />
      <Tulip x={150} s={0.78} y={39} fill="#dc6d6a" />
      <Tulip x={166} s={0.9} y={39} fill={GOLD} />
      <path d="M0 40Q60 37 120 38.6T240 38V40Z" fill="#7da76d" />
    </>
  ),
  easter: (
    <>
      <Hill x={-20} w={160} h={9} fill="#a9c39a" />
      <Hill x={100} w={170} h={11} fill="#93b487" />
      <Tree x={30} s={0.8} y={35} leaves={['#8fb67c', '#7da76d', '#a4c68f', '#8fb67c']} />
      <Tulip x={62} s={0.85} y={39} fill={GOLD} />
      <Tulip x={74} s={0.7} y={39} fill="#dc6d6a" />
      <Egg x={98} y={39.4} fill="#7da3cf" band="#f4ead2" tilt={-8} />
      <Egg x={112} y={39.6} s={0.85} fill={GOLD} band="#b8512f" tilt={7} />
      <Tulip x={132} s={0.9} y={39} fill="#c77bb4" />
      <g transform="translate(168 39)" fill="#b08a68">
        <ellipse cx="0" cy="-7" rx="8.6" ry="7" />
        <circle cx="8.4" cy="-14.6" r="4.6" />
        <g className="season-ears">
          <path d="M6.6 -18Q3 -26 5.6 -31Q9.4 -27 8.6 -18.4ZM10 -18.4Q10 -27 14 -30Q15.4 -24 12 -17.4Z" />
        </g>
        <circle cx="-8.4" cy="-6" r="2.8" fill="#f4ead2" />
        <ellipse cx="6" cy="-1.4" rx="5" ry="1.7" />
        <circle cx="10" cy="-15.4" r=".8" fill="#22201b" />
      </g>
      <Egg x={194} y={39.6} fill="#d98aa5" band="#f4ead2" tilt={10} />
      <Egg x={208} y={39.4} s={0.9} fill="#7fb08a" band="#f4ead2" tilt={-6} />
      <Tulip x={225} s={0.9} y={39} fill="#dc6d6a" />
      <path d="M0 40Q60 37 120 38.6T240 38V40Z" fill="#7da76d" />
    </>
  ),
  summer: (
    <>
      <g transform="translate(76 31)">
        <circle r="8.6" fill="#e8ab3a" />
        <g className="season-turn" stroke="#e8ab3a" strokeWidth="1.4" strokeLinecap="round">
          {Array.from({ length: 12 }, (_, i) => (
            <path
              key={i}
              d={i % 2 ? 'M0 -11.6V-14' : 'M0 -11.6V-16.4'}
              transform={`rotate(${i * 30})`}
            />
          ))}
        </g>
      </g>
      <path
        d="M0 40V32.4Q7 30.4 14 32.4T28 32.4T42 32.4T56 32.4T70 32.4T84 32.4T98 32.4T112 32.4T126 32.4T140 32.4T154 32.4T168 34L176 40Z"
        fill="#6fa3bd"
      />
      <g className="season-boat">
        <path
          d="M118 8V29M119.4 10L130 27H119.4ZM116.6 13L109 27H116.6Z"
          fill={SNOW}
          stroke={INK}
          strokeWidth=".8"
        />
        <path d="M106 29H132L128 34.4H110Z" fill={RED} />
      </g>
      <path
        d="M0 40V36Q8 34 16 36T32 36T48 36T64 36T80 36T96 36T112 36T128 36T144 36T160 37L168 40Z"
        fill="#5689a6"
      />
      <path d="M146 40Q170 33 240 35V40Z" fill="#dcc48d" />
      <g transform="translate(202 37) rotate(9)">
        <path d="M0 0V-31" stroke={BARK} strokeWidth="1.5" />
        <path d="M-19 -19A19 14 0 0 1 19 -19Z" fill={RED} />
        <path d="M-9 -19Q-8 -29 0 -33Q8 -29 9 -19Z" fill="#f4ead2" />
        <path d="M-3 -19Q-3 -28 0 -33Q3 -28 3 -19Z" fill={RED} />
      </g>
      <circle cx="176" cy="34.4" r="3.4" fill="#f4ead2" />
      <path
        d="M176 31Q179 34 176.6 37.8M172.8 33.4Q176 33 179.4 35"
        fill="none"
        stroke="#4d78c9"
        strokeWidth="1"
      />
      <path
        d="M150 12q3 -3 5.4 0q2.4 -3 5.4 0M166 7q2.2 -2.2 4 0q1.8 -2.2 4 0"
        fill="none"
        stroke={INK}
        strokeWidth="1"
        strokeLinecap="round"
      />
    </>
  ),
  autumn: (
    <>
      <Hill x={-20} w={160} h={11} fill="#cfae74" />
      <Hill x={96} w={170} h={13} fill="#bd9357" />
      <Tree x={26} s={0.85} y={36} leaves={ORANGES} />
      <Tree x={54} s={0.68} y={34} leaves={[...ORANGES].reverse()} />
      <Fir x={82} s={0.7} y={36} />
      <Tree x={196} s={1.12} y={36} leaves={[...ORANGES].reverse()} />
      <Tree x={224} s={0.8} y={36} leaves={ORANGES} />
      <g transform="translate(150 39)">
        <path d="M-2 0Q-1.4 -5 -2 -7H2Q1.4 -5 2 0Z" fill="#f0e2c4" />
        <path d="M-7 -6.4A7 6.6 0 0 1 7 -6.4Z" fill={RED} />
        <g fill="#f4ead2">
          <circle cx="-3" cy="-9" r="1" />
          <circle cx="1" cy="-11" r="1.1" />
          <circle cx="4" cy="-8" r=".8" />
        </g>
      </g>
      <g transform="translate(114 39)" fill="#d9772e">
        <ellipse cx="-3.4" cy="-4.4" rx="3.8" ry="4.6" />
        <ellipse cx="3.4" cy="-4.4" rx="3.8" ry="4.6" />
        <ellipse cy="-4.6" rx="3.4" ry="5" fill="#e48b3f" />
        <path
          d="M0 -9Q.4 -12 2.6 -12.6"
          fill="none"
          stroke={FIR_DEEP}
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </g>
      <g fill="#c8642b">
        <path className="season-swing" d="M170 14q4 -1 5 3q-4 1.4 -5 -3Z" />
        <path
          className="season-swing season-late"
          d="M130 20q3.6 -2 5.4 1.6q-3.6 2 -5.4 -1.6Z"
          fill={GOLD}
        />
      </g>
      <path d="M0 40Q50 36.6 110 38.6T240 37.6V40Z" fill="#a9793f" />
    </>
  ),
  midautumn: (
    <>
      <circle cx="156" cy="17" r="13.5" fill="#efc765" />
      <g fill="#dcae48" transform="translate(36 0)">
        <circle cx="114" cy="12" r="2.6" />
        <circle cx="125" cy="22" r="3.2" />
        <circle cx="126" cy="10" r="1.6" />
      </g>
      <path
        d="M112 27q5 -4.4 10 0q6 -2 8 3H108q0 -3 4 -3ZM88 14q4 -3.6 8 0q5 -1.4 6.4 2.4H85q0 -2.4 3 -2.4Z"
        fill="var(--rule)"
      />
      <g fill="none" stroke="#6d9a5e" strokeWidth="2" strokeLinecap="round">
        <path d="M14 40Q16 20 26 4M26 40Q27 26 36 14" />
      </g>
      <path
        d="M17 24Q28 20 34 24Q26 27 17 24ZM21 14Q32 9 39 13Q30 17 21 14ZM29 25Q40 22 46 27Q36 29 29 25ZM18 22Q9 18 4 22Q11 25 18 22ZM22 12Q14 7 9 10Q15 14 22 12Z"
        fill="#7dab6b"
      />
      <g transform="translate(66 40)" fill="#f0e6d2" stroke={INK} strokeWidth=".5">
        <ellipse cx="0" cy="-5" rx="6.4" ry="5" />
        <path d="M3.4 -12Q1.6 -18 3.6 -20.6Q6 -17 5.6 -12ZM6.6 -12Q7 -18 9.6 -19.6Q10.4 -15 8.6 -11Z" />
        <circle cx="6" cy="-10" r="3.6" />
        <circle cx="7.4" cy="-10.6" r=".5" fill="#22201b" />
      </g>
      <path d="M172 4Q206 13 240 3" fill="none" stroke={INK} strokeWidth=".9" />
      <Lantern x={181} y={6.2} drop={3} s={0.9} />
      <g transform="translate(206 8.4)">
        <g className="season-swing season-late">
          <path d="M0 0V4" stroke={GOLD} strokeWidth=".9" />
          <circle cy="16" r="11.4" fill="none" stroke={GOLD} strokeWidth="1.1" />
          <path
            d="M0 4.6L2.6 12.4H10.8L4.2 17.2L6.7 25.2L0 20.4L-6.7 25.2L-4.2 17.2L-10.8 12.4H-2.6Z"
            fill={RED}
          />
          <path
            d="M0 4.6V20.4M10.8 12.4L-4.2 17.2M6.7 25.2L-2.6 12.4M-6.7 25.2L2.6 12.4M-10.8 12.4L4.2 17.2"
            stroke={GOLD}
            strokeWidth=".7"
          />
        </g>
      </g>
      <Lantern x={230} y={5.6} drop={3} s={0.9} />
    </>
  ),
}

export function Vignette({ scene, className }: { scene: Scene; className?: string }) {
  return (
    <svg
      viewBox="0 0 240 40"
      preserveAspectRatio="xMaxYMax slice"
      aria-hidden="true"
      focusable="false"
      className={className}
      data-scene={scene}
    >
      {ART[scene]}
    </svg>
  )
}
