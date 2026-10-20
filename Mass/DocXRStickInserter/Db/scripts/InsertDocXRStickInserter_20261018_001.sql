INSERT INTO dt.documentworkertypes
  ("id", "name", "displayname", "jsondefaultconfig", "changedate", "editor", "extension")
SELECT
  '27533962-41f4-48e3-8e92-2dbe6a0b9928'::uuid,
  'DocXRStickInserter',
  'Insert R Stick',
  '{
  "obligatory": {
    "tag": {
      "default-value": "",
      "description": "Tag formantu, w miejscu którego zostanie wstawiona nalepka R (obraz PNG)"
    }
  },
  "optional": {
    "property-path": {
      "default-value": "",
      "description": "JSONPath do numeru nadawczego w modelu, np. ''sprawa.przesylka.numerNadawczy''. Numer może być w postaci z nalepki (nawias, spacje)"
    },
    "property-expression": {
      "default-value": "",
      "description": "Wyrażenie zwracające numer nadawczy (używane, gdy property-path jest puste)"
    },
    "mail-type": {
      "default-value": "auto",
      "description": "Rodzaj numeru: auto (same cyfry = krajowy, z literami = zagraniczny), domestic (GS1 SSCC, 20 cyfr, kod GS1-128),
       international (UPU S10, 13 znaków, np. RR473124829PL, kod Code 128)"
    },
    "label-width-mm": {
      "default-value": 48,
      "description": "Szerokość nalepki w mm. 48×12 mm mieści się w oknie nadawcy koperty C65 (najwyżej 49×13 mm); standardowa nalepka PP ma 65×25 mm"
    },
    "label-height-mm": {
      "default-value": 12,
      "description": "Wysokość nalepki w mm"
    },
    "dpi": {
      "default-value": 600,
      "description": "Rozdzielczość grafiki (72-2400), zapisywana w PNG. Przy 600 DPI kod jest ostry na wydruku"
    },
    "width": {
      "default-value": 0,
      "description": "Szerokość obrazu przekazywana do wstawienia w dokument (jak w DocXBarcodeInserter). 0 = wyliczona z label-width-mm przy 96 DPI"
    },
    "height": {
      "default-value": 0,
      "description": "Wysokość obrazu przekazywana do wstawienia w dokument. 0 = wyliczona z label-height-mm przy 96 DPI"
    },
    "validate-check-digit": {
      "default-value": true,
      "description": "Sprawdzanie cyfry kontrolnej numeru (GS1 mod 10 / UPU S10). Numer ze złą cyfrą nie zostanie wstawiony"
    },
    "draw-border": {
      "default-value": false,
      "description": "Czarna ramka wokół nalepki (nalepka Poczty Polskiej jej nie ma)"
    },
    "condition-property-path": {
      "default-value": "",
      "description": "nazwa property typu bool pobierana z serializowanego modelu - warunek wstawiania nalepki"
    },
    "conditional-expression": {
      "default-value": "",
      "description": "dynamiczne wyrażenie warunkowe wykorzystujące właściwości z modelu, np. ''formModel.Polecony == true''"
    }
  },
  
  "description": "Generuje nalepkę R listu poleconego (czerwona litera R, kod kreskowy GS1-128 dla numeru krajowego lub Code 128 dla zagranicznego, numer pod kodem) z numeru nadawczego z modelu i wstawia ją jako obraz PNG w miejscu formantu o podanym tagu. Brak numeru lub numer niepoprawny: nalepka nie jest wstawiana, błąd trafia do logu"
}',
  NOW(),
  'XK64EA',
  'docx'
WHERE NOT EXISTS (
  SELECT 1 FROM dt.documentworkertypes
  WHERE "id" = '27533962-41f4-48e3-8e92-2dbe6a0b9928'::uuid
    OR "name" = 'DocXRStickInserter'
);

-- Verify insertion
SELECT "id", "name", "displayname", "changedate", "editor"
FROM dt.documentworkertypes
WHERE "name" = 'DocXRStickInserter';
