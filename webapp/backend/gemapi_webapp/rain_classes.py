"""Classification séquentielle commune des hauteurs observées en millimètres."""
import math

BLUES = ("#e0f1fc","#b7dcf3","#77b9e2","#358bc3","#146499","#083d69")


def classify(values):
    """Quantiles interpolés des positions admissibles, avec seuils arrondis."""
    values = sorted(x for x in values if x is not None and x >= 0)
    if not values:
        return []
    lo, hi = values[0], values[-1]
    count = min(6, len(set(values)), math.ceil(math.sqrt(len(values))))
    if hi-lo <= max(0.2, 0.02*hi):
        count = 1
    cuts = []
    for i in range(1, count):
        rank = i*(len(values)-1)/count
        left = math.floor(rank)
        value = values[left]+(rank-left)*(values[math.ceil(rank)]-values[left])
        if value > 0:
            step = 10 ** math.floor(math.log10(min(value, (hi-lo)/count)))
            cut = round(round(value/step)*step, 8)
            if 0 < cut < hi and lo <= cut and (not cuts or cut > cuts[-1]):
                cuts.append(cut)
    if count > 1 and not cuts:
        # Une série dominée par les zéros peut avoir tous ses quantiles à zéro.
        midpoint = (lo+hi)/2
        rounded = float(f"{midpoint:.3g}")
        cuts.append(rounded if lo < rounded < hi else midpoint)
    cuts.append(hi)
    return [{"max":v, "color":BLUES[round(i*5/(len(cuts)-1))] if len(cuts)>1 else BLUES[0]}
            for i,v in enumerate(cuts)]
