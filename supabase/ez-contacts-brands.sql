-- Every eyewear brand listed on ezcontacts.com/eyewear/brands (25 Dec 2026), spelled as EZ Contacts spells it,
-- so each can be picked in the app and matched in EZ's PO files. Left out: "Customer Supplied Frame"
-- (their lens replacement service, not a brand) and contact lens brands.
-- Adds only names that are missing, ignoring case, accents and punctuation; existing brands are not changed.
-- No discounts, store accounts or terms are set here. Profit starts at the app's default (5%).
-- Safe to run more than once.
with listed as (
  select btrim(n) as name from regexp_split_to_table($brands$
Abercrombie & Fitch|Adensco|Adidas|Adidas Sport|Agent Provocateur by Linda Farrow|Airlock|Aiyin|Akoni|Alain Mikli
Alexander McQueen|ALTUZARRA|Andy Wolf|Ann Taylor|Anna Sui|Anna-Karin Karlsson|Anne Klein|Armani Exchange|Arnette
Artistik Galerie|AZZEDINE ALAÏA
Balenciaga|Bally|Balmain|Banana Republic|Barloon|Bebe|Bejune|Biggu|BMW|Bobbi Brown|Bollé|Bolle by Bushnell|Bolon
Bongo|Boomba|Boss Orange|Bottega Veneta|Boucheron|Brendel|Briko|Brilliance|Brioni|Brooks Brothers|Brunello Cucinelli
Bugatti|Burberry|Bvlgari|Bvlgari Eyewear
C-see|Calvin Klein|Calvin Klein Collection|Calvin Klein Jeans|Calvin Klein Platinum|Canada Goose|Canali
CAROLINA HERRERA|Carrera|Cazal|Celine|Celine Cl|Champion|Chesterfield|Chloé|CHOPARD|Christian Lacroix
Christopher Kane|Claiborne|Coach|COCO SONG|Columbia|Comfort Flex|Converse|Converse (All Star)|Costa Del Mar
Cover Girl|Cutler and Gross
Dana Buchman|David Beckham|Denim|Derek Lam|Destiny|Diccilo|Diesel|DIFF OPTICAL|DIFF SUN|Dior|Disney|Diva|DKNY
Dolce & Gabbana|Dragon|Draper James|Dries Van Noten by Linda Farrow|Dsquared2|DUNHILL
Easyclip|ECO|Elasta|Elie Saab Couture|Ellen Tracy|Elliott Ives|Elton John|Emilia|Emilio Pucci|Emozioni
Emporio Armani|Erdem by Linda Farrow|Ermenegildo Zegna|Escada|ESCADA OPTICAL|ESCADA SUN|Etro|Exces|Eyebobs
Face a Face|Fendi|Ferrari|Ferrari Scuderia|Fila|Flexon|Float|Fossil|Fred|Fundamentals|Furla
Gallery|Gant|GAP|Garett Leight|Genesis|Geoffrey Beene|Giorgio Armani|Givenchy|Grande|Gucci|Guess|Guess By Marciano
Guess Factory|Guess Jeans|Gunnar|Gx by Gwen Stefani
Hackett|Hackett Bespoke|Harley Davidson|HD Z Tech Standard|Hollister|Hugo Boss|Humphrey's
ic! berlin|ic! Berlin Amg|ic! Berlin Mercedes Benz|iRock|ISABEL MARANT
J. Landon|Jack Spade|Jaguar|Jeremy Scott by Linda Farrow|Jhane Barnes|Jimmy Choo|JOE|John Varvatos|Jones New York
Joseph Abboud|Juicy Couture|Just Cavalli
Kaenon|Karl Lagerfeld|Kartell|Kate Spade|Kate Young for Tura|Kein|Kenneth Cole|Kenneth Cole New York
Kenneth Cole Reaction|Kensie|Kenzo|Kewl|Kilter|Koali Morel|Kris Van Assche by Linda Farrow
L.G.R.|Lacoste|LANVIN|Legre|Lenton and Rusby|Levi's|Liberty Sport|Lightec Morel|Lilly Pulitzer|Linda Farrow|Liu Jo
Liz Claiborne|Loewe|Longchamp|Lotto|Love Moschino|Lozza|Lucis|Lucky Brand|Lulu
Maison Margiela|Marc Jacobs|Marc Jacobs Runway|MarchoNYC|Marcolin|Marni|Matthew Williamson by Linda Farrow|Maui Jim
Max Mara|Max&Co|MCALLISTER|MCM|MCM Worldwide|McQ|Menizzi|Michael Kors|Missoni|Miu Miu|Modo|Moncler|Montblanc
Mooi Eyewear|Moschino
Nautica|Nicole Miller|Nike|NINA RICCI|Nine West|No 21 by Linda Farrow|Nomad Morel
Oakley|Oakley Meta|Oakley Youth|Oakley Youth Optical|OGI Eyewear|Oio|Oliver Peoples|Omega|Optika|Optipak
Original Penguin Eye|Originale Morel|Otis & Piper
Paradigm|Paul Smith|PeachTree|Persol|Philipp Plein|Phillip Lim by Linda Farrow|Pierre Cardin|Polaroid|Police|Polo
Polo Prep|Pomellato|Porsche Design|Practical Collection|Prada|Prada Linea Rossa|Prodesign|Prorx|ProSight Safety|Puma
Quay|Quiksilver
Rag & Bone|Ralph|Ralph Lauren|Ray Ban Junior Optical|Ray-Ban|Ray-Ban Junior|Ray-Ban Meta Gen 2|Reebok
Retrosuperfuture|Revo|Revo Eyewear|Roberto Cavalli|Roxy
Safilo Italy|Saint Laurent|Salvatore Ferragamo|Sandro|Scotch & Soda|Scream|Seraphin|Serengeti|Serengeti by Bushnell
Sferoflex|SIGNATURE|Silhouette|Silhouette Eyewear|Simply Lite|Skaga|Skechers|Sliik|Slimfold|Smith|Spy|Spy Optic
SPYDER|Starck Eyes|Stark|Stella McCartney|Stuart Weitzman|Sunlites|Swarovski|Switch Vision
T Henri|Takila|Ted Baker|Thom Browne|Tiffany|Timberland|Timex|Tod's|Tom Ford|Tom Ford Icon
Tom Ford Private Collection|Tomas Maier|Tommy Hilfiger|Tonino Lamborghini|Tory Burch|Trussardi|Tumi|TURA
Uber|Under Armour
Valentino Eyewear|Vera Wang|Versace|Vesari|Victoria Beckham|Viva|Vivienne Westwood|Vogue|Vuarnet
Web Eyewear|Wiliwili|Windie|Wolverine|Woofi|WOOW
Yalea
Zac Posen|Zeiss|Zigna
$brands$, '[|\n]') as n
   where btrim(n) <> ''
)
insert into public.brands (name)
select l.name from listed l
 where not exists (
   select 1 from public.brands b
    where regexp_replace(translate(lower(b.name), 'éèêëïîàâç', 'eeeeiiaac'), '[^a-z0-9]', '', 'g')
        = regexp_replace(translate(lower(l.name), 'éèêëïîàâç', 'eeeeiiaac'), '[^a-z0-9]', '', 'g'));
