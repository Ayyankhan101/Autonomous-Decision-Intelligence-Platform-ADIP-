# JevCity: An Experimental Project. Submission pack

Authors: Muhammad Ayyan Khan and Zarghuna Farman. Department of Data Science, Institute of Management Sciences, Peshawar.
Course: Professional Practices. Instructor: Professor Arbab Waseem. December 2026.

## What is here

| File | What it is | Marking item |
| --- | --- | --- |
| `01-Proposal/proposal.pdf` | One-page proposal | Proposal and progress, 10% |
| `02-Progress-Report/progress.pdf` | Three-page progress report, plan against actual | Proposal and progress, 10% |
| `03-Final-Report/main.pdf` | Final report: title page, then the paper in IEEE conference format, 8 pages, 35 references | Final report, 50% |
| `04-Source-Code/jevcity-adip-source.zip` | Source code, with a `README.md` that says how to run and test it | Code and technical work, 20% |
| `05-Presentation/slides.pdf` | Slides for the 10-minute talk | Presentation and viva, 20% |
| `05-Presentation/speaker-script.pdf` (text: `speaker-script.md`) | What to say on each slide with times, demo plan, and viva questions with answers | Presentation and viva |
| `05-Presentation/demo-clip.mp4` | Silent screen recording with captions, 102 seconds | Presentation and viva |
| `FACTS.md` | Where every number comes from. The numbers of 28 December are in the last section | Viva preparation |
| `REFERENCE-CHECK.md` | What was and was not confirmed for each reference | Professional practice |
| `assets/` | Screenshots, the script that takes them, and the main experiment with its result file | Evidence |

Online demo: <https://jevcity-tau.vercel.app> (sign-in required, simulated cases, real public feeds for information only; since 28 December the adviser is the trained Laya, with a switch to the scripted one; the cases shown at the start have scripted answers).

The final report, the slides and the speaker script were updated on 28 December 2026 with the numbers of that day. The title page of the report names both dates. The source package was made again on the same day and holds the code that the report describes. The proposal, the progress report and the clip describe the state of 26 December.
Repository: <https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP->

## Rebuild the PDFs

The title and author details are in `meta.tex`, the shared look in `jevdoc.sty`. After a change, run `sh build.sh` in each of the folders 01, 02, 03 and 05. `xelatex`, `pdflatex`, `bibtex` and `pandoc` are needed, and the macOS fonts Charter and Avenir Next. The proposal must stay at one page and the final report at 6 to 8 pages.
