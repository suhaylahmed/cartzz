import { storeLogoForUrl } from "@/lib/cart";

// Same artwork as public/brand/. Outlined letters, so the wordmark never depends on a loaded font.
const cartPath = "M57.7 149.5Q43 149.5 31.1 142.6Q19.2 135.6 12.3 123.7Q5.5 111.8 5.5 97.3Q5.5 82.6 12.3 70.8Q19.2 59 31.1 52.1Q43 45.3 57.7 45.3Q69.3 45.3 79.2 49.6Q89.1 53.9 96.2 62.1L83.6 74.8Q79 69.3 72.3 66.4Q65.7 63.6 57.7 63.6Q48.2 63.6 40.9 67.9Q33.5 72.2 29.3 79.8Q25.1 87.4 25.1 97.3Q25.1 107.2 29.3 114.8Q33.5 122.3 40.9 126.8Q48.2 131.2 57.7 131.2Q65.7 131.2 72.3 128.3Q79 125.5 83.8 120L96.2 132.7Q89.3 140.7 79.3 145.1Q69.3 149.5 57.7 149.5ZM166.1 149.5Q152.4 149.5 141.2 142.7Q130.1 135.8 123.7 124Q117.2 112.2 117.2 97.5Q117.2 82.8 123.7 71Q130.1 59.2 141.1 52.2Q152.2 45.3 166.1 45.3Q177.4 45.3 186.4 50Q195.3 54.8 200.8 63.1Q206.3 71.4 206.9 82.3V112.4Q206.3 123.2 200.9 131.6Q195.6 140 186.6 144.8Q177.7 149.5 166.1 149.5ZM169.2 131.6Q183.3 131.6 192 122Q200.6 112.4 200.6 97.5Q200.6 87.2 196.7 79.5Q192.8 71.8 185.7 67.5Q178.5 63.2 169 63.2Q159.6 63.2 152.3 67.6Q145 72 140.9 79.7Q136.8 87.4 136.8 97.3Q136.8 107.4 140.9 115.1Q145 122.8 152.4 127.2Q159.8 131.6 169.2 131.6ZM199.3 147.4V120.4L202.9 96L199.3 71.8V47.4H218.5V147.4ZM243.5 147.4V47.4H262.4V147.4ZM262.4 90.3 255.3 87.2Q255.3 68 264.1 56.7Q273 45.3 289.6 45.3Q297.2 45.3 303.3 47.9Q309.4 50.6 314.7 56.7L302.2 69.5Q299.1 66.1 295.3 64.7Q291.5 63.2 286.4 63.2Q275.9 63.2 269.2 69.9Q262.4 76.7 262.4 90.3ZM358.3 147.4V5.5H377.2V147.4ZM333.7 64.7V47.4H401.9V64.7Z";
const firstZPath = "M421.9 137.1 481.2 57.7H503.6L444.2 137.1ZM421.9 147.4V137.1L438.7 130.1H502.3V147.4ZM425.4 64.7V47.4H503.6V57.7L486.1 64.7Z";
const lastZPath = "M524.5 137.1 583.9 57.7H606.2L546.9 137.1ZM524.5 147.4V137.1L541.4 130.1H605V147.4ZM528.1 64.7V47.4H606.2V57.7L588.8 64.7Z";
const wordViewBox = "0 0 611.7 154.4";
/** Rounds every corner of the letters by half this width. */
const wordStroke = 11;

/** Your carts, nested. Draws in the text color without the blue tile; `mono` drops the lime wheels and the fade. */
export function BrandGlyph({ size, mono = false, className }: { size?: number; mono?: boolean; className?: string }) {
  return <svg className={className} width={size} height={size} viewBox="0 0 128 128" fill="currentColor" aria-hidden="true">
    <path className="glyph-behind" opacity={mono ? undefined : .68} d="M81.37 37.5A9.5 9.5 0 0 1 82.19 44.39L74.65 73.39A9.5 9.5 0 0 1 73.83 75.5H82.46A4.5 4.5 0 0 0 86.82 72.13L94.36 43.13A4.5 4.5 0 0 0 90 37.5Z" />
    <path className="glyph-behind" opacity={mono ? undefined : .38} d="M98.37 37.5A9.5 9.5 0 0 1 99.19 44.39L91.65 73.39A9.5 9.5 0 0 1 90.83 75.5H99.46A4.5 4.5 0 0 0 103.82 72.13L111.36 43.13A4.5 4.5 0 0 0 107 37.5Z" />
    <g stroke="currentColor" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M31 42H73L65.46 71H38.83Z" /><path d="M15 27H21.5Q27 27 28.3 32L38.83 71" fill="none" />
    </g>
    <g fill={mono ? undefined : "var(--green)"}><circle cx="47" cy="99" r="9" /><circle cx="88" cy="99" r="9" /></g>
  </svg>;
}

/** “cartzz”, with the z’s fading back like the nested carts. Letters use the text color. */
export function Wordmark({ className = "" }: { className?: string }) {
  return <svg className={("wordmark " + className).trim()} viewBox={wordViewBox} fill="currentColor" stroke="currentColor"
    strokeWidth={wordStroke} strokeLinejoin="round" aria-hidden="true">
    <path d={cartPath} /><path className="wordmark-z" d={firstZPath} /><path className="wordmark-z last" d={lastZPath} />
  </svg>;
}

/** Oversized footer wordmark that fades out towards the bottom. */
export function FadedWordmark({ className }: { className?: string }) {
  return <svg className={className} viewBox={wordViewBox} aria-hidden="true">
    <defs>
      <linearGradient id="wordmark-fade" x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="#fff" stopOpacity=".3" /><stop offset=".95" stopColor="#fff" stopOpacity=".04" />
      </linearGradient>
      <mask id="wordmark-shape"><g fill="#fff" stroke="#fff" strokeWidth={wordStroke} strokeLinejoin="round">
        <path d={cartPath} /><path d={firstZPath} opacity=".74" /><path d={lastZPath} opacity=".5" />
      </g></mask>
    </defs>
    <rect width="100%" height="100%" fill="url(#wordmark-fade)" mask="url(#wordmark-shape)" />
  </svg>;
}

export function Brand() {
  return <a className="brand" href="/" aria-label="Cartzz home">
    <span className="brand-icon"><BrandGlyph /></span>
    <Wordmark />
  </a>;
}

export function RetailerLogo({ url, size = 16 }: { url: string; size?: number }) {
  const logo = storeLogoForUrl(url);
  return logo ? <img className="retailer-inline-logo" src={logo} width={size} height={size} alt="" /> : null;
}
