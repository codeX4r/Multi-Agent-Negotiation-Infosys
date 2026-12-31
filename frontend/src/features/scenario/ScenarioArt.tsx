export function ScenarioArt({ id }: { id: string }) {
  const wash = `url(#wash-${id})`;
  return (
    <svg aria-hidden="true" viewBox="0 0 320 112" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={`wash-${id}`} x2="0" y2="1">
          <stop stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".04" />
        </linearGradient>
      </defs>
      {id === 'vendor' && (
        <g fill={wash}>
          {[38, 50, 42, 66, 56, 74, 92, 62, 80, 39].map((height, i) => (
            <g key={i} transform={`translate(${i * 34 - 8} ${119 - height})`}>
              <path d={`M0 8 23 0 23 ${height}H0Z`} opacity=".55" />
              <path d={`M23 0 34 8V${height}H23Z`} fill="#092330" />
              <path d={`M6 11V${height}M12 9V${height}M18 7V${height}`} stroke="#082430" strokeWidth="3" strokeDasharray="3 2" />
            </g>
          ))}
          <path d="m0 96 62-26 28 9 41-26 28 12 52-37 27 14 53-27 29 7" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="211" cy="28" r="3" fill="white" />
        </g>
      )}
      {id === 'job' && (
        <g>
          <circle cx="216" cy="51" r="32" fill={wash} />
          <path d="M0 85H80V64H93V78H119V56H140V72H156V46H176V64H183V80H220V67H250V51H275V74H320V112H0Z" fill="#241f40" />
          <path d="M0 0H320M38 0V112M100 0V112M162 0V112M224 0V112M286 0V112M0 37H320M0 87H320" stroke="#100e25" strokeWidth="4" />
          <path d="M133 112 162 82H230L270 112" fill={wash} />
          <path d="M147 103h-21l-6-27q11-6 23 0zM253 103h21l6-27q-11-6-23 0z" fill="#110f26" />
        </g>
      )}
      {id === 'budget' && [36, 58, 84].map((height, i) => (
        <g key={i} transform={`translate(${88 + i * 64} ${101 - height})`}>
          <path fill={wash} d={`M0 0 29 12V${height + 12}L0 ${height}Z`} />
          <path fill="currentColor" opacity=".26" d={`M29 12 58 0V${height}L29 ${height + 12}Z`} />
          <path fill="currentColor" d="M0 0 29-12 58 0 29 12Z" />
        </g>
      ))}
      {id === 'custom' && (
        <g transform="rotate(-18 202 68)">
          <ellipse cx="202" cy="68" rx="119" ry="17" fill="none" stroke="currentColor" opacity=".5" />
          <circle cx="202" cy="68" r="52" fill="#0b172f" />
          <circle cx="202" cy="68" r="52" fill={wash} />
          <path d="M83 68a119 17 0 0 0 238 0" fill="none" stroke="currentColor" strokeWidth="3" />
          <circle cx="119" cy="80" r="5" fill="white" />
        </g>
      )}
    </svg>
  );
}
