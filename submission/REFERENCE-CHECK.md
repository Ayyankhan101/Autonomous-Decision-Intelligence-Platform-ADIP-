# Reference check (25 December 2026)

The final report cites 35 sources. Every entry in `03-Final-Report/references.bib` is cited in the text, and the build reports no undefined citations. This file replaces the check of 22 December.

What was done on which day:

- **22 December:** each of the first 33 sources was looked up on the web. "Matched" means that the title, authors, venue or publisher, and year agreed with at least one web source at that time. It does not mean that every source was read in full.
- **25 December:** the wording of the two ethics codes was checked (see below), two sources were added and checked (the Khyber Pakhtunkhwa Emergency Rescue Service Act and WCAG 2.2), and one detail of the IEEE entry was added. The other 31 entries were **not** opened again on 25 December, so their "Accessed" dates still say 22 December.

Details that could not be confirmed were left out of the bibliography instead of being guessed. No page number, DOI or reference was invented. Before you submit, open each DOI or link once yourself; that takes about fifteen minutes.

## The two ethics codes: what was and was not verified on 25 December

| Source | Verified | Not verified |
| --- | --- | --- |
| ACM Code of Ethics and Professional Conduct (2018) | The titles of all principles 1.1 to 4.2, the adoption date (ACM Council, 22 June 2018) and the sentences quoted in the report from 2.5 and 2.9 were read in a copy of ACM's own PDF of the Code that a university course site reproduces (`people.cs.umass.edu/~phaas/INFO150/acm-code-of-ethics-and-professional-conduct.pdf`). The report uses these clauses: 1.2, 1.3, 1.4, 1.5, 1.6, 2.1, 2.3, 2.4, 2.5, 2.7, 2.9, 3.6, 3.7. Their titles in the report match that copy. | The primary page `https://www.acm.org/code-of-ethics` still refuses automated access (HTTP 403), so the copy was not compared with the publisher's page by a tool. The report cites the primary page. |
| IEEE Code of Ethics | The full current wording was read on an IEEE society site that reproduces the Code (IEEE Circuits and Systems Society, `ieee-cas.org/about/ieee-code-ethics`). Every phrase the report puts in quotation marks is in that text word for word: "hold paramount the safety, health, and welfare of the public"; "to acknowledge and correct errors"; "to credit properly the contributions of others"; "to improve the understanding by individuals and society of the capabilities and societal implications of conventional and emerging technologies, including intelligent systems" (the report shortens the middle with an ellipsis). A search result (IEEE Spectrum, 29 July 2020) says the IEEE Board of Directors approved the current revisions at its meeting of 28 and 29 June 2020; the bibliography entry says "revised Jun. 2020" on that basis. | The primary page at ieee.org returned no readable text to the tools. The society page shows no item numbers, and older copies on other sites number an earlier version differently. The report therefore cites the IEEE Code by quoted phrase and gives **no item numbers**. "Sec. 7.8" of the IEEE Policies comes from the page address and from other IEEE pages, not from the policy document itself. |

What to do: open both primary pages once in a browser and compare the clause titles and quoted phrases in Section VI of the report.

## Added on 25 December

| Key | Source | What was checked |
| --- | --- | --- |
| kprescue2012 | The Khyber Pakhtunkhwa Emergency Rescue Service Act, 2012 (Khyber Pakhtunkhwa Act No. XV of 2012) | The gazette copy on the provincial assembly's site (`pakp.gov.pk`) was downloaded and read. It is a scan; the title, the Act number, the gazette date (20 September 2012), the preamble (quoted in the report: "provide timely response, rescue and emergency medical treatment") and section 3 (the service is "Rescue 1122") are legible. Later amendments (2014, 2019, 2022 are listed on the same site) were not read. The report claims no link with the service. |
| wcag22 | Web Content Accessibility Guidelines (WCAG) 2.2, W3C Recommendation, 12 December 2024 | Title, status and date read on `w3.org/TR/WCAG22/`. The report says that no accessibility audit was done and claims no conformance. |

Looked for and left out: Pakistan's Prevention of Electronic Crimes Act, 2016, and any national data-protection law. Only search summaries were seen, not an official text, and it could not be confirmed that a general data-protection law is in force. The report says that it cites no other national law.

## Still needs your own check

| Source | Issue | What to do |
| --- | --- | --- |
| IEEE Std 7000-2021 | No DOI was found, so it is cited by number, title and publisher only. | Optional: add the DOI if your library shows one. |
| EU AI Act (Regulation 2024/1689) | Annex III point 5(d) and the titles of Articles 9 to 15 were confirmed on 22 December. The date from which the high-risk rules apply has reportedly been changed by later proposals, so the report states no dates. | Do not add application dates without checking the Official Journal. |
| GDELT | The project asks users to cite the GDELT Project with a link, which the report does. The academic GDELT paper was dropped because its title could not be confirmed. | None. |
| Laya checkpoint licence | The model's source publishes no licence metadata (`docs/jevcity/CHECKPOINT_CARD.md`). The report says the licence is unverified. The repository README calls the stack Apache-2.0; the report does not repeat that for the checkpoint. | None, unless you can confirm the licence with the model's publisher. |

## Matched sources (22 December; not reopened on 25 December unless marked)

| Key | Source | Note |
| --- | --- | --- |
| amodei2016 | Amodei et al., Concrete problems in AI safety, arXiv, 2016 | arXiv identifier cited |
| guo2017 | Guo et al., On calibration of modern neural networks, ICML 2017 | Source of temperature scaling |
| parasuraman2000 | Parasuraman, Sheridan, Wickens, IEEE Trans. SMC-A, 2000 | DOI |
| parasuraman1997 | Parasuraman and Riley, Human Factors, 1997 | DOI |
| endsley1995 | Endsley, Human Factors, 1995 | DOI |
| mitchell2019 | Mitchell et al., Model cards for model reporting, FAccT 2019 | Page numbers not confirmed, omitted |
| gebru2021 | Gebru et al., Datasheets for datasets, CACM 2021 | DOI |
| nist2023 | NIST AI 100-1, AI Risk Management Framework 1.0, 2023 | DOI |
| ieee7000 | IEEE Std 7000-2021 | No DOI |
| iso42001 | ISO/IEC 42001:2023 | Standard number and title |
| euai2024 | Regulation (EU) 2024/1689 | EUR-Lex link |
| acmcode2018 | ACM Code of Ethics and Professional Conduct, 2018 | Rechecked 25 December, see above |
| ieeecode | IEEE Code of Ethics | Rechecked 25 December, see above |
| luxen2011 | Luxen and Vetter, Real-time routing with OpenStreetMap data, ACM SIGSPATIAL 2011 | OSRM paper |
| schneier1999 | Schneier and Kelsey, Secure audit logs to support computer forensics, ACM TISSEC, 1999 | DOI |
| crosby2009 | Crosby and Wallach, Efficient data structures for tamper-evident logging, USENIX Security 2009 | Page numbers not confirmed, omitted |
| rudin2019 | Rudin, Stop explaining black box machine learning models..., Nature Machine Intelligence, 2019 | DOI |
| imran2015 | Imran et al., Processing social media messages in mass emergency: a survey, ACM Computing Surveys, 2015 | DOI |
| sinnott1984 | Sinnott, Virtues of the haversine, Sky and Telescope, 1984 | No DOI |
| sphere2018 | The Sphere Handbook, 2018 edition | The Sphere Association is named as author; a separate publisher was not confirmed, so none is given |
| shneiderman2022 | Shneiderman, Human-Centered AI, Oxford University Press, 2022 | Book |
| zippenfenig2023 | Zippenfenig, Open-Meteo.com weather API, Zenodo | Concept DOI, so it points to all versions |
| mosqueira2023 | Mosqueira-Rey et al., Human-in-the-loop machine learning: a state of the art, 2023 | DOI |
| mlx2023 | Hannun, Digani, Katharopoulos, Collobert, MLX, Apple, 2023 | Authors corrected during checking; MIT licence |
| reason2000 | Reason, Human error: models and management, BMJ, 2000 | DOI |
| leveson2011 | Leveson, Engineering a Safer World, MIT Press, 2011 | Book |
| geifman2017 | Geifman and El-Yaniv, Selective classification for deep neural networks, NIPS 2017 | |
| chow1970 | Chow, On optimum recognition error and reject tradeoff, IEEE Trans. Information Theory, 1970 | DOI |
| usgs | USGS Earthquake Hazards Program, FDSN event web service | Web page; accessed 22 Dec 2026 |
| eonet | NASA EONET API v3 | Web page; accessed 22 Dec 2026 |
| gdacs | GDACS | Web page; accessed 22 Dec 2026 |
| gdelt | The GDELT Project | Web page; citation requested by the project |
| osm | OpenStreetMap data under the ODbL 1.0 | Licence attribution |

## Data and software licences recorded in the report

OpenStreetMap data: ODbL, attribution required. Open-Meteo: CC BY 4.0 for data; the free API is for non-commercial use only. USGS: public domain, credit requested. OSRM: BSD-2-Clause. MLX: MIT. The repository itself is Apache 2.0. The licence of the Laya checkpoint is not published by its source, and the report says so.
