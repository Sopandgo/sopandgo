# Pipette Performance Check (Demo)

## 1. Purpose

This procedure describes a routine gravimetric check of air-displacement pipettes between calibrations.

## 2. Scope

Single-channel adjustable pipettes (P10 to P1000) used in the lab.

**Disclaimer: This is a demonstrational document only and should not be used for actual laboratory work without verification by qualified personnel.**

## 3. Responsibilities

* Each user checks their assigned pipettes once per month.
* The lab manager reviews the log and arranges service for failed pipettes.

## 4. Materials and Equipment

1. Analytical balance (readability 0.1 mg or better)
2. Weighing vessel with lid
3. Deionized water at room temperature
4. Thermometer
5. Matching pipette tips

## 5. Procedure

Figure 1 shows the whole check at a glance.

![Flowchart of the monthly gravimetric check: equilibrate, tare, pre-wet, weigh and calculate, then pass or fail against the limits in Table 1](assets/gravimetric-check-flow.png)

1. **Equilibrate:** Keep water, pipette, and tips in the room for at least 1 hour. Record the water temperature.
2. **Tare:** Place the weighing vessel on the balance and tare it.
3. **Pre-wet:** Aspirate and dispense the test volume three times to wet the tip.
4. **Weigh:** Dispense the nominal volume into the vessel and record the mass. Repeat for 10 readings.
5. **Calculate:** Multiply each mass by the Z factor for the recorded water temperature (Table 2) to get the volume.
6. **Assess:** Compare the mean volume (accuracy) and the coefficient of variation (precision) to the limits in Table 1.

| Nominal volume | Accuracy limit | Precision limit |
| --- | --- | --- |
| 10 µL | ± 1.0 % | ≤ 0.8 % |
| 100 µL | ± 0.8 % | ≤ 0.3 % |
| 1000 µL | ± 0.8 % | ≤ 0.3 % |

*Table 1: Example acceptance limits for this demo.*

| Water temperature | Z factor (µL/mg) |
| --- | --- |
| 18 °C | 1.0025 |
| 19 °C | 1.0026 |
| 20 °C | 1.0028 |
| 21 °C | 1.0030 |
| 22 °C | 1.0032 |
| 23 °C | 1.0034 |
| 24 °C | 1.0037 |
| 25 °C | 1.0039 |

*Table 2: Z factors for deionized water at normal air pressure, rounded for this demo.*

## 6. Results

* **Pass:** Record the result in the pipette log and attach a dated check label.
* **Fail:** Label the pipette "Do not use", remove it from service, and inform the lab manager.

## 7. Records

Keep the pipette log for at least three years. Each check is one row, as in Table 3.

| Date | Pipette | Volume | Mean volume | Accuracy | Precision (CV) | Result | Initials |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-11-02 | P100-03 | 100 µL | 99.62 µL | −0.38 % | 0.21 % | Pass | RA |
| 2026-11-02 | P1000-02 | 1000 µL | 1003.1 µL | +0.31 % | 0.12 % | Pass | RA |
| 2026-11-02 | P10-01 | 10 µL | 9.84 µL | −1.60 % | 0.92 % | **Fail** | RA |
| 2026-11-09 | P10-01 | 10 µL | 9.97 µL | −0.30 % | 0.55 % | Pass | LM |

*Table 3: Example entries in the pipette log. P10-01 passed again after service.*
