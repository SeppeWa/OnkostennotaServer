export const FIXED_BESTUURSTAKEN = [
  "-9",
  "-12",
  "-16",
  "+16",
  "Hoofdleiding",
  "Groepsverantwoordelijke",
  "Kassier",
  "Secretaris",
  "VZW",
  "Jeugdraad - deeljeugdraad",
  "Gewestraadslid",
  "Parochieraad",
  "Boekjesverantwoordelijke",
  "Wijkverantwoordelijke",
  "Drankverantwoordelijke",
  "Fototoestelverantwoordelijke",
  "Sociale media verantwoordelijke",
  "EHBO verantwoordelijke",
  "KLJ kledijverantwoordelijke",
  "Sportfeestverantwoordelijke",
  "Vendelverantwoordelijke",
  "Wimpelverantwoordelijke",
  "Dansverantwoordelijke",
  "Piramideverantwoordelijke",
  "Touwtrekverantwoordelijke",
  "Loopverantwoordelijke",
  "Verjaardagen",
  "Vraag van de maand / Ik weet wat jij niet weet",
  "Vliegende reporter",
  "Feestcomité",
  "Notulist",
  "Klokjesverantwoordelijke",
  "Kampplaatsverantwoordelijke",
  "Websiteverantwoordelijke",
  "Materiaalverantwoordelijke - hygiënisch assistent",
  "PR-verantwoordelijke",
  "Fixers en interieur",
  "Tentverantwoordelijke",
  "Subsidies",
  "Werkgroep fuif",
  "Wat als geen fuif",
  "Werkgroep kaas & wijn",
  "Werkgroep dia-avond",
  "Werkgroep ledenwerving",
  "Werkgroep startdag + zomerbar",
  "Werkgroep verkoop",
  "Werkgroep streekbierenavond",
  "Werkgroep bedankingsfeestje",
  "OLF",
];

export const BESTUURSTAAK_ALIASES = {
  kassier: "Kassier",
  fixers: "Fixers en interieur",
};

export const ensureFixedBestuurstakenForOrganisatie = async (
  executor,
  organisatieId,
) => {
  for (const [oldNaam, newNaam] of Object.entries(BESTUURSTAAK_ALIASES)) {
    await executor.query(
      `UPDATE bestuurstaken
       SET naam = ?
       WHERE organisatieId = ?
         AND naam = ?
         AND isDeleted = 0`,
      [newNaam, organisatieId, oldNaam],
    );
  }

  for (const naam of FIXED_BESTUURSTAKEN) {
    await executor.query(
      `INSERT INTO bestuurstaken (organisatieId, naam, isDeleted)
       SELECT ?, ?, 0
       WHERE NOT EXISTS (
         SELECT 1
         FROM bestuurstaken
         WHERE organisatieId = ?
           AND naam = ?
           AND isDeleted = 0
       )`,
      [organisatieId, naam, organisatieId, naam],
    );
  }
};
