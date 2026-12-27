/* Généré par scripts/check_cartographic_charter.py --write-js. */
(function(root){
  const data = {
  "version": "0.1.2-draft.2",
  "status": "provisoire",
  "families": [
    {
      "id": "desordres",
      "label": "Désordres",
      "group": "Suivi du patrimoine",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Point",
        "Line",
        "Polygon"
      ],
      "styles": {
        "Point": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "marker",
                  "enabled": true,
                  "shape": "circle",
                  "size": {
                    "value": 3.8,
                    "unit": "mm"
                  },
                  "fill": {
                    "rgb": "#D13531",
                    "alpha": 1
                  },
                  "stroke": {
                    "rgb": "#FFFFFF",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.32,
                    "unit": "mm"
                  },
                  "angle": 0
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#D13531",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 1.1,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#D13531",
                    "alpha": 0.3
                  },
                  "stroke": {
                    "rgb": "#D13531",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.65,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Point": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        },
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        },
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "observations",
      "label": "Observations localisées",
      "group": "Suivi du patrimoine",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Point",
        "Line",
        "Polygon"
      ],
      "styles": {
        "Point": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "marker",
                  "enabled": true,
                  "shape": "diamond",
                  "size": {
                    "value": 3.5,
                    "unit": "mm"
                  },
                  "fill": {
                    "rgb": "#5253B8",
                    "alpha": 1
                  },
                  "stroke": {
                    "rgb": "#FFFFFF",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.32,
                    "unit": "mm"
                  },
                  "angle": 0
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#5253B8",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.95,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#5253B8",
                    "alpha": 0.27
                  },
                  "stroke": {
                    "rgb": "#5253B8",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.65,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Point": {
          "gemapi-desktop": true,
          "gemapi-terrain": false,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": false,
          "app": true
        },
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": false,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": false,
          "app": true
        },
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": false,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": false,
          "app": true
        }
      }
    },
    {
      "id": "prestations",
      "label": "Prestations",
      "group": "Prestations",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Point",
        "Line",
        "Polygon"
      ],
      "styles": {
        "Point": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "marker",
                  "enabled": true,
                  "shape": "circle",
                  "size": {
                    "value": 3.7,
                    "unit": "mm"
                  },
                  "fill": {
                    "rgb": "#8C43B5",
                    "alpha": 1
                  },
                  "stroke": {
                    "rgb": "#FFFFFF",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.32,
                    "unit": "mm"
                  },
                  "angle": 0
                }
              ]
            },
            "1": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "marker",
                  "enabled": true,
                  "shape": "square",
                  "size": {
                    "value": 3.7,
                    "unit": "mm"
                  },
                  "fill": {
                    "rgb": "#8C43B5",
                    "alpha": 1
                  },
                  "stroke": {
                    "rgb": "#FFFFFF",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.32,
                    "unit": "mm"
                  },
                  "angle": 0
                }
              ]
            },
            "2": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "marker",
                  "enabled": true,
                  "shape": "diamond",
                  "size": {
                    "value": 3.7,
                    "unit": "mm"
                  },
                  "fill": {
                    "rgb": "#8C43B5",
                    "alpha": 1
                  },
                  "stroke": {
                    "rgb": "#FFFFFF",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.32,
                    "unit": "mm"
                  },
                  "angle": 0
                }
              ]
            },
            "3": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "marker",
                  "enabled": true,
                  "shape": "triangle",
                  "size": {
                    "value": 3.7,
                    "unit": "mm"
                  },
                  "fill": {
                    "rgb": "#8C43B5",
                    "alpha": 1
                  },
                  "stroke": {
                    "rgb": "#FFFFFF",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.32,
                    "unit": "mm"
                  },
                  "angle": 0
                }
              ]
            }
          },
          "classification": {
            "field": "statut_id",
            "categories": [
              {
                "value": "421801d8-30be-4a5a-8e18-cb2b9ac0ea37",
                "label": "Terminé",
                "symbol": "0"
              },
              {
                "value": "58554fd0-fcc2-45b6-aa19-cc4a897af3fb",
                "label": "Planifié",
                "symbol": "1"
              },
              {
                "value": "9ee713ca-13a1-4358-b5d8-fa79627fc256",
                "label": "En cours",
                "symbol": "2"
              },
              {
                "value": "fdd48590-aace-4693-946e-80c1f4d8693f",
                "label": "Annulé",
                "symbol": "3"
              }
            ],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#8C43B5",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 1.0,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            },
            "1": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#8C43B5",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 1.0,
                    "unit": "mm"
                  },
                  "pattern": "dash"
                }
              ]
            },
            "2": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#8C43B5",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 1.0,
                    "unit": "mm"
                  },
                  "pattern": "dot"
                }
              ]
            },
            "3": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#8C43B5",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 1.0,
                    "unit": "mm"
                  },
                  "pattern": "dash dot"
                }
              ]
            }
          },
          "classification": {
            "field": "statut_id",
            "categories": [
              {
                "value": "421801d8-30be-4a5a-8e18-cb2b9ac0ea37",
                "label": "Terminé",
                "symbol": "0"
              },
              {
                "value": "58554fd0-fcc2-45b6-aa19-cc4a897af3fb",
                "label": "Planifié",
                "symbol": "1"
              },
              {
                "value": "9ee713ca-13a1-4358-b5d8-fa79627fc256",
                "label": "En cours",
                "symbol": "2"
              },
              {
                "value": "fdd48590-aace-4693-946e-80c1f4d8693f",
                "label": "Annulé",
                "symbol": "3"
              }
            ],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#8C43B5",
                    "alpha": 0.28
                  },
                  "stroke": {
                    "rgb": "#8C43B5",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.65,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            },
            "1": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#8C43B5",
                    "alpha": 0.28
                  },
                  "stroke": {
                    "rgb": "#8C43B5",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.65,
                    "unit": "mm"
                  },
                  "pattern": "dash"
                }
              ]
            },
            "2": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#8C43B5",
                    "alpha": 0.28
                  },
                  "stroke": {
                    "rgb": "#8C43B5",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.65,
                    "unit": "mm"
                  },
                  "pattern": "dot"
                }
              ]
            },
            "3": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#8C43B5",
                    "alpha": 0.28
                  },
                  "stroke": {
                    "rgb": "#8C43B5",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.65,
                    "unit": "mm"
                  },
                  "pattern": "dash dot"
                }
              ]
            }
          },
          "classification": {
            "field": "statut_id",
            "categories": [
              {
                "value": "421801d8-30be-4a5a-8e18-cb2b9ac0ea37",
                "label": "Terminé",
                "symbol": "0"
              },
              {
                "value": "58554fd0-fcc2-45b6-aa19-cc4a897af3fb",
                "label": "Planifié",
                "symbol": "1"
              },
              {
                "value": "9ee713ca-13a1-4358-b5d8-fa79627fc256",
                "label": "En cours",
                "symbol": "2"
              },
              {
                "value": "fdd48590-aace-4693-946e-80c1f4d8693f",
                "label": "Annulé",
                "symbol": "3"
              }
            ],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Point": {
          "gemapi-desktop": false,
          "gemapi-terrain": true,
          "seah-suivi-desktop": false,
          "seah-suivi-terrain": true,
          "app": false
        },
        "Line": {
          "gemapi-desktop": false,
          "gemapi-terrain": true,
          "seah-suivi-desktop": false,
          "seah-suivi-terrain": true,
          "app": false
        },
        "Polygon": {
          "gemapi-desktop": false,
          "gemapi-terrain": true,
          "seah-suivi-desktop": false,
          "seah-suivi-terrain": true,
          "app": false
        }
      }
    },
    {
      "id": "vegetation",
      "label": "Végétation",
      "group": "Composants du patrimoine",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Point",
        "Line",
        "Polygon"
      ],
      "styles": {
        "Point": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "marker",
                  "enabled": true,
                  "shape": "circle",
                  "size": {
                    "value": 2.8,
                    "unit": "mm"
                  },
                  "fill": {
                    "rgb": "#3D8751",
                    "alpha": 1
                  },
                  "stroke": {
                    "rgb": "#FFFFFF",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.24,
                    "unit": "mm"
                  },
                  "angle": 0
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "8.5",
            "font_unit": "Point",
            "color": "#3D8751",
            "placement": "around_point",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.7",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "15000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#3D8751",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.65,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "8",
            "font_unit": "Point",
            "color": "#3D8751",
            "placement": "line",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.65",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "15000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#3D8751",
                    "alpha": 0.23
                  },
                  "stroke": {
                    "rgb": "#3D8751",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.48,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "9",
            "font_unit": "Point",
            "color": "#3D8751",
            "placement": "polygon",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.8",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "20000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Point": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        },
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        },
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "parties_physiques",
      "label": "Parties physiques",
      "group": "Composants du patrimoine",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Line",
        "Polygon"
      ],
      "styles": {
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#BC9769",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.65,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "8",
            "font_unit": "Point",
            "color": "#BC9769",
            "placement": "line",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.65",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "15000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#BC9769",
                    "alpha": 0.23
                  },
                  "stroke": {
                    "rgb": "#BC9769",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.48,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "9",
            "font_unit": "Point",
            "color": "#BC9769",
            "placement": "polygon",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.8",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "20000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        },
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "structures_constitutives",
      "label": "Structures constitutives",
      "group": "Composants du patrimoine",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Line",
        "Polygon"
      ],
      "styles": {
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#866F60",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.7,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "8",
            "font_unit": "Point",
            "color": "#866F60",
            "placement": "line",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.65",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "15000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#866F60",
                    "alpha": 0.23
                  },
                  "stroke": {
                    "rgb": "#866F60",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.48,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "9",
            "font_unit": "Point",
            "color": "#866F60",
            "placement": "polygon",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.8",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "20000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        },
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "ouvrages_particuliers",
      "label": "Ouvrages particuliers",
      "group": "Composants du patrimoine",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Point",
        "Line",
        "Polygon"
      ],
      "styles": {
        "Point": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "marker",
                  "enabled": true,
                  "shape": "square",
                  "size": {
                    "value": 3,
                    "unit": "mm"
                  },
                  "fill": {
                    "rgb": "#D49529",
                    "alpha": 1
                  },
                  "stroke": {
                    "rgb": "#FFFFFF",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.24,
                    "unit": "mm"
                  },
                  "angle": 0
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "8.5",
            "font_unit": "Point",
            "color": "#D49529",
            "placement": "around_point",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.7",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "15000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#D49529",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.7,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "8",
            "font_unit": "Point",
            "color": "#D49529",
            "placement": "line",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.65",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "15000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#D49529",
                    "alpha": 0.23
                  },
                  "stroke": {
                    "rgb": "#D49529",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.48,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "9",
            "font_unit": "Point",
            "color": "#D49529",
            "placement": "polygon",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.8",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "20000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Point": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        },
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        },
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "reseaux_equipements",
      "label": "Réseaux et équipements",
      "group": "Composants du patrimoine",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Point",
        "Line",
        "Polygon"
      ],
      "styles": {
        "Point": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "marker",
                  "enabled": true,
                  "shape": "hexagon",
                  "size": {
                    "value": 3,
                    "unit": "mm"
                  },
                  "fill": {
                    "rgb": "#007F70",
                    "alpha": 1
                  },
                  "stroke": {
                    "rgb": "#FFFFFF",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.24,
                    "unit": "mm"
                  },
                  "angle": 0
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "8.5",
            "font_unit": "Point",
            "color": "#007F70",
            "placement": "around_point",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.7",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "15000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#007F70",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.7,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "8",
            "font_unit": "Point",
            "color": "#007F70",
            "placement": "line",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.65",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "15000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#007F70",
                    "alpha": 0.23
                  },
                  "stroke": {
                    "rgb": "#007F70",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.48,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "9",
            "font_unit": "Point",
            "color": "#007F70",
            "placement": "polygon",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.8",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "20000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Point": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        },
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        },
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "ouvrages_hydrauliques",
      "label": "Ouvrages hydrauliques",
      "group": "Composants du patrimoine",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Point",
        "Line",
        "Polygon"
      ],
      "styles": {
        "Point": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "marker",
                  "enabled": true,
                  "shape": "triangle",
                  "size": {
                    "value": 3,
                    "unit": "mm"
                  },
                  "fill": {
                    "rgb": "#929292",
                    "alpha": 1
                  },
                  "stroke": {
                    "rgb": "#FFFFFF",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.24,
                    "unit": "mm"
                  },
                  "angle": 0
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "8.5",
            "font_unit": "Point",
            "color": "#929292",
            "placement": "around_point",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.7",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "15000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#929292",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.7,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "8",
            "font_unit": "Point",
            "color": "#929292",
            "placement": "line",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.65",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "15000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        },
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#929292",
                    "alpha": 0.23
                  },
                  "stroke": {
                    "rgb": "#929292",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.48,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "9",
            "font_unit": "Point",
            "color": "#929292",
            "placement": "polygon",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.8",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "20000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Point": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        },
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        },
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "equipements_mesure",
      "label": "Équipements de mesure",
      "group": "Composants du patrimoine",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Point"
      ],
      "styles": {
        "Point": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "marker",
                  "enabled": true,
                  "shape": "cross_fill",
                  "size": {
                    "value": 3.1,
                    "unit": "mm"
                  },
                  "fill": {
                    "rgb": "#C9529E",
                    "alpha": 1
                  },
                  "stroke": {
                    "rgb": "#FFFFFF",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.24,
                    "unit": "mm"
                  },
                  "angle": 0
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "8.5",
            "font_unit": "Point",
            "color": "#C9529E",
            "placement": "around_point",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.7",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "15000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Point": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "cheminements",
      "label": "Cheminements",
      "group": "Composants du patrimoine",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Line"
      ],
      "styles": {
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#000000",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.65,
                    "unit": "mm"
                  },
                  "pattern": "dot"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "8",
            "font_unit": "Point",
            "color": "#000000",
            "placement": "line",
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.65",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            },
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "15000",
              "scaleMin": "0"
            },
            "font_family": "Arial Black",
            "font_weight": 75,
            "font_fallbacks": [
              "DejaVu Sans",
              "Sans Serif"
            ]
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "troncons_virtuels",
      "label": "Tronçons",
      "group": "Digues et tronçons",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Line"
      ],
      "styles": {
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1.0,
          "symbols": {
            "0": {
              "opacity": 1.0,
              "parts": [
                {
                  "kind": "markers_along_line",
                  "enabled": true,
                  "placement": "FirstVertex",
                  "rotate": true,
                  "symbol": {
                    "opacity": 1.0,
                    "parts": [
                      {
                        "kind": "marker",
                        "enabled": true,
                        "shape": "line",
                        "size": {
                          "value": 4.0,
                          "unit": "mm"
                        },
                        "fill": {
                          "rgb": "#FF9F48",
                          "alpha": 1.0
                        },
                        "stroke": {
                          "rgb": "#FF9F48",
                          "alpha": 1.0
                        },
                        "stroke_width": {
                          "value": 0.55,
                          "unit": "mm"
                        },
                        "angle": 0.0
                      }
                    ]
                  }
                },
                {
                  "kind": "markers_along_line",
                  "enabled": true,
                  "placement": "LastVertex",
                  "rotate": true,
                  "symbol": {
                    "opacity": 1.0,
                    "parts": [
                      {
                        "kind": "marker",
                        "enabled": true,
                        "shape": "line",
                        "size": {
                          "value": 4.0,
                          "unit": "mm"
                        },
                        "fill": {
                          "rgb": "#FF9F48",
                          "alpha": 1.0
                        },
                        "stroke": {
                          "rgb": "#FF9F48",
                          "alpha": 1.0
                        },
                        "stroke_width": {
                          "value": 0.55,
                          "unit": "mm"
                        },
                        "angle": 0.0
                      }
                    ]
                  }
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "9",
            "font_unit": "Point",
            "scale_visibility": {
              "scaleVisibility": "1",
              "scaleMax": "25000",
              "scaleMin": "0"
            },
            "buffer": {
              "bufferDraw": "1",
              "bufferSize": "0.8",
              "bufferSizeUnits": "MM",
              "bufferColor": "255,255,255,255"
            }
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": false,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": false,
          "app": true
        }
      }
    },
    {
      "id": "digues",
      "label": "Digues",
      "group": "Digues et tronçons",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Line"
      ],
      "styles": {
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#FF9F48",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.85,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": true,
            "font_size": "9",
            "font_unit": "Point",
            "scale_visibility": {
              "mergeLines": "0",
              "zIndex": "0",
              "scaleMin": "0",
              "fontMinPixelSize": "3",
              "scaleMax": "25000",
              "obstacleType": "1",
              "obstacle": "1",
              "upsidedownLabels": "0",
              "drawLabels": "1",
              "unplacedVisibility": "0",
              "fontLimitPixelSize": "0",
              "maxNumLabels": "2000",
              "labelPerPart": "0",
              "minFeatureSize": "0",
              "obstacleFactor": "1",
              "scaleVisibility": "1",
              "limitNumLabels": "0",
              "fontMaxPixelSize": "10000"
            },
            "buffer": {
              "bufferSize": "0.69999999999999996",
              "bufferSizeUnits": "MM",
              "bufferJoinStyle": "128",
              "bufferNoFill": "1",
              "bufferDraw": "1",
              "bufferOpacity": "1",
              "bufferSizeMapUnitScale": "3x:0,0,0,0,0,0",
              "bufferBlendMode": "0",
              "bufferColor": "255,255,255,255,rgb:1,1,1,1"
            }
          },
          "scale_visibility": true,
          "min_scale": "75000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "systemes",
      "label": "Emprises des systèmes d’endiguement",
      "group": "Digues et tronçons",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Polygon"
      ],
      "styles": {
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#FF9F48",
                    "alpha": 0.5019607843137255
                  },
                  "stroke": {
                    "rgb": "#FF9F48",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.48,
                    "unit": "mm"
                  },
                  "pattern": "dot"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "1e+08",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "ah_sections",
      "label": "Cours d’eau AH",
      "group": "Aménagements hydrauliques",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Line"
      ],
      "styles": {
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#397FB6",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.6,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "ah_ouvrage",
      "label": "Ouvrages AH",
      "group": "Aménagements hydrauliques",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Line"
      ],
      "styles": {
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#344D85",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.8,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "ah_stockage",
      "label": "Zones de stockage AH",
      "group": "Aménagements hydrauliques",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Polygon"
      ],
      "styles": {
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#169DA5",
                    "alpha": 0.2
                  },
                  "stroke": {
                    "rgb": "#169DA5",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.48,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "ah",
      "label": "Emprises des aménagements hydrauliques",
      "group": "Aménagements hydrauliques",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Polygon"
      ],
      "styles": {
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": null,
                  "stroke": {
                    "rgb": "#345886",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.48,
                    "unit": "mm"
                  },
                  "pattern": "dash"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "1e+08",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "milieux_naturels",
      "label": "Milieux naturels",
      "group": "Milieux naturels",
      "editions": [
        "gemapi"
      ],
      "geometries": [
        "Polygon"
      ],
      "styles": {
        "Polygon": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#8BAB66",
                    "alpha": 0.15
                  },
                  "stroke": {
                    "rgb": "#8BAB66",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.48,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "12",
            "font_unit": "Point",
            "scale_visibility": {
              "mergeLines": "0",
              "zIndex": "0",
              "scaleMin": "0",
              "fontMinPixelSize": "3",
              "scaleMax": "25000",
              "obstacleType": "1",
              "obstacle": "1",
              "upsidedownLabels": "0",
              "drawLabels": "1",
              "unplacedVisibility": "0",
              "fontLimitPixelSize": "0",
              "maxNumLabels": "2000",
              "labelPerPart": "0",
              "minFeatureSize": "0",
              "obstacleFactor": "1",
              "scaleVisibility": "1",
              "limitNumLabels": "0",
              "fontMaxPixelSize": "10000"
            },
            "buffer": {
              "bufferSize": "1",
              "bufferSizeUnits": "MM",
              "bufferJoinStyle": "128",
              "bufferNoFill": "1",
              "bufferDraw": "0",
              "bufferOpacity": "1",
              "bufferSizeMapUnitScale": "3x:0,0,0,0,0,0",
              "bufferBlendMode": "0",
              "bufferColor": "250,250,250,255,rgb:0.9803922,0.9803922,0.9803922,1"
            }
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "cours_eau",
      "label": "Cours d’eau",
      "group": "Cours d’eau",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Line"
      ],
      "styles": {
        "Line": {
          "status": "valide",
          "source": "proposition-draft.2",
          "opacity": 1,
          "symbols": {
            "0": {
              "opacity": 1,
              "parts": [
                {
                  "kind": "line",
                  "enabled": true,
                  "stroke": {
                    "rgb": "#1F78B4",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.5,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": true,
            "field_or_expression": "designation",
            "expression": false,
            "font_size": "9",
            "font_unit": "Point",
            "scale_visibility": {
              "mergeLines": "0",
              "zIndex": "0",
              "scaleMin": "0",
              "fontMinPixelSize": "3",
              "scaleMax": "25000",
              "obstacleType": "1",
              "obstacle": "1",
              "upsidedownLabels": "0",
              "drawLabels": "1",
              "unplacedVisibility": "0",
              "fontLimitPixelSize": "0",
              "maxNumLabels": "2000",
              "labelPerPart": "0",
              "minFeatureSize": "0",
              "obstacleFactor": "1",
              "scaleVisibility": "1",
              "limitNumLabels": "0",
              "fontMaxPixelSize": "10000"
            },
            "buffer": {
              "bufferSize": "0.69999999999999996",
              "bufferSizeUnits": "MM",
              "bufferJoinStyle": "128",
              "bufferNoFill": "1",
              "bufferDraw": "1",
              "bufferOpacity": "1",
              "bufferSizeMapUnitScale": "3x:0,0,0,0,0,0",
              "bufferBlendMode": "0",
              "bufferColor": "250,250,250,255,rgb:0.9803922,0.9803922,0.9803922,1"
            }
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Line": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    },
    {
      "id": "contour_administratif",
      "label": "Contour administratif",
      "group": "Territoire",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Polygon"
      ],
      "styles": {
        "Polygon": {
          "status": "valide",
          "source": "gemapi-desktop",
          "opacity": 1.0,
          "symbols": {
            "0": {
              "opacity": 1.0,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": null,
                  "stroke": {
                    "rgb": "#DE1414",
                    "alpha": 1.0
                  },
                  "stroke_width": {
                    "value": 0.9,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": false,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": false
        }
      }
    },
    {
      "id": "bassin_hydrographique",
      "label": "Bassin hydrographique",
      "group": "Territoire",
      "editions": [
        "gemapi"
      ],
      "geometries": [
        "Polygon"
      ],
      "styles": {
        "Polygon": {
          "status": "valide",
          "source": "gemapi-desktop",
          "opacity": 1.0,
          "symbols": {
            "0": {
              "opacity": 1.0,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": null,
                  "stroke": {
                    "rgb": "#000000",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.9,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true
        }
      }
    },
    {
      "id": "communes",
      "label": "Communes",
      "group": "Territoire",
      "editions": [
        "gemapi",
        "seah-suivi"
      ],
      "geometries": [
        "Polygon"
      ],
      "styles": {
        "Polygon": {
          "status": "valide",
          "source": "gemapi-desktop",
          "opacity": 1.0,
          "symbols": {
            "0": {
              "opacity": 1.0,
              "parts": [
                {
                  "kind": "fill",
                  "enabled": true,
                  "fill": {
                    "rgb": "#000000",
                    "alpha": 0.0
                  },
                  "stroke": {
                    "rgb": "#000000",
                    "alpha": 1
                  },
                  "stroke_width": {
                    "value": 0.46,
                    "unit": "mm"
                  },
                  "pattern": "solid"
                }
              ]
            }
          },
          "classification": {
            "field": null,
            "categories": [],
            "rules": []
          },
          "labels": {
            "enabled": false
          },
          "scale_visibility": false,
          "min_scale": "100000000",
          "max_scale": "0"
        }
      },
      "visibility": {
        "Polygon": {
          "gemapi-desktop": true,
          "gemapi-terrain": true,
          "seah-suivi-desktop": true,
          "seah-suivi-terrain": true,
          "app": true
        }
      }
    }
  ],
  "legend": {
    "status": "valide",
    "groups": [
      {
        "label": "Suivi du patrimoine",
        "families": [
          "desordres",
          "observations"
        ]
      },
      {
        "label": "Prestations",
        "families": [
          "prestations"
        ]
      },
      {
        "label": "Composants du patrimoine",
        "families": [
          "vegetation",
          "parties_physiques",
          "structures_constitutives",
          "ouvrages_particuliers",
          "reseaux_equipements",
          "ouvrages_hydrauliques",
          "equipements_mesure",
          "cheminements"
        ]
      },
      {
        "label": "Digues et tronçons",
        "families": [
          "digues",
          "troncons_virtuels",
          "systemes"
        ]
      },
      {
        "label": "Aménagements hydrauliques",
        "families": [
          "ah_sections",
          "ah_ouvrage",
          "ah_stockage",
          "ah"
        ]
      },
      {
        "label": "Milieux naturels",
        "families": [
          "milieux_naturels"
        ]
      },
      {
        "label": "Cours d’eau",
        "families": [
          "cours_eau"
        ]
      },
      {
        "label": "Territoire",
        "families": [
          "contour_administratif",
          "communes",
          "bassin_hydrographique"
        ]
      },
      {
        "label": "Fonds de carte",
        "families": []
      }
    ],
    "app_final": [
      "Météorologie",
      "Hydrométrie"
    ]
  },
  "render_order": {
    "status": "valide",
    "direction": "bottom_to_top",
    "levels": [
      {
        "id": "fonds",
        "label": "Fond cartographique sélectionné"
      },
      {
        "id": "rasters",
        "label": "LiDAR et rasters complémentaires"
      },
      {
        "id": "communes_polygon",
        "families": [
          "communes"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "bassin_hydrographique_polygon",
        "families": [
          "bassin_hydrographique"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "contour_administratif_polygon",
        "families": [
          "contour_administratif"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "cours_eau_line",
        "families": [
          "cours_eau"
        ],
        "geometry": "Line"
      },
      {
        "id": "milieux_naturels_polygon",
        "families": [
          "milieux_naturels"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "ah_polygon",
        "families": [
          "ah"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "ah_stockage_polygon",
        "families": [
          "ah_stockage"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "ah_ouvrage_line",
        "families": [
          "ah_ouvrage"
        ],
        "geometry": "Line"
      },
      {
        "id": "ah_sections_line",
        "families": [
          "ah_sections"
        ],
        "geometry": "Line"
      },
      {
        "id": "systemes_polygon",
        "families": [
          "systemes"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "digues_line",
        "families": [
          "digues"
        ],
        "geometry": "Line"
      },
      {
        "id": "troncons_virtuels_line",
        "families": [
          "troncons_virtuels"
        ],
        "geometry": "Line"
      },
      {
        "id": "cheminements_line",
        "families": [
          "cheminements"
        ],
        "geometry": "Line"
      },
      {
        "id": "equipements_mesure_point",
        "families": [
          "equipements_mesure"
        ],
        "geometry": "Point"
      },
      {
        "id": "ouvrages_hydrauliques_polygon",
        "families": [
          "ouvrages_hydrauliques"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "ouvrages_hydrauliques_line",
        "families": [
          "ouvrages_hydrauliques"
        ],
        "geometry": "Line"
      },
      {
        "id": "ouvrages_hydrauliques_point",
        "families": [
          "ouvrages_hydrauliques"
        ],
        "geometry": "Point"
      },
      {
        "id": "reseaux_equipements_polygon",
        "families": [
          "reseaux_equipements"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "reseaux_equipements_line",
        "families": [
          "reseaux_equipements"
        ],
        "geometry": "Line"
      },
      {
        "id": "reseaux_equipements_point",
        "families": [
          "reseaux_equipements"
        ],
        "geometry": "Point"
      },
      {
        "id": "ouvrages_particuliers_polygon",
        "families": [
          "ouvrages_particuliers"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "ouvrages_particuliers_line",
        "families": [
          "ouvrages_particuliers"
        ],
        "geometry": "Line"
      },
      {
        "id": "ouvrages_particuliers_point",
        "families": [
          "ouvrages_particuliers"
        ],
        "geometry": "Point"
      },
      {
        "id": "structures_constitutives_polygon",
        "families": [
          "structures_constitutives"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "structures_constitutives_line",
        "families": [
          "structures_constitutives"
        ],
        "geometry": "Line"
      },
      {
        "id": "parties_physiques_polygon",
        "families": [
          "parties_physiques"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "parties_physiques_line",
        "families": [
          "parties_physiques"
        ],
        "geometry": "Line"
      },
      {
        "id": "vegetation_polygon",
        "families": [
          "vegetation"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "vegetation_line",
        "families": [
          "vegetation"
        ],
        "geometry": "Line"
      },
      {
        "id": "vegetation_point",
        "families": [
          "vegetation"
        ],
        "geometry": "Point"
      },
      {
        "id": "prestations_polygon",
        "families": [
          "prestations"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "prestations_line",
        "families": [
          "prestations"
        ],
        "geometry": "Line"
      },
      {
        "id": "prestations_point",
        "families": [
          "prestations"
        ],
        "geometry": "Point"
      },
      {
        "id": "observations_polygon",
        "families": [
          "observations"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "observations_line",
        "families": [
          "observations"
        ],
        "geometry": "Line"
      },
      {
        "id": "observations_point",
        "families": [
          "observations"
        ],
        "geometry": "Point"
      },
      {
        "id": "desordres_polygon",
        "families": [
          "desordres"
        ],
        "geometry": "Polygon"
      },
      {
        "id": "desordres_line",
        "families": [
          "desordres"
        ],
        "geometry": "Line"
      },
      {
        "id": "desordres_point",
        "families": [
          "desordres"
        ],
        "geometry": "Point"
      },
      {
        "id": "etiquettes",
        "label": "Étiquettes métier"
      },
      {
        "id": "selection",
        "label": "Sélection et numérisation"
      }
    ]
  },
  "urgency": {
    "semantics": "valides",
    "palette_status": "valide",
    "order": "date_observation DESC, id ASC",
    "generic_default_app": true,
    "states": [
      {
        "id": "RefUrgence:4",
        "label": "Élevée",
        "kind": "reference",
        "fill": "#c62828",
        "stroke": "#7f1d1d",
        "line": "#b91c1c"
      },
      {
        "id": "RefUrgence:3",
        "label": "Intermédiaire",
        "kind": "reference",
        "fill": "#f6c90e",
        "stroke": "#5f4b00",
        "line": "#8a6d00"
      },
      {
        "id": "RefUrgence:1",
        "label": "Faible",
        "kind": "reference",
        "fill": "#2e7d32",
        "stroke": "#14532d",
        "line": "#23712a"
      },
      {
        "id": "RefUrgence:99",
        "label": "Indéfini",
        "kind": "reference",
        "fill": "#7a7f87",
        "stroke": "#41464d",
        "line": "#666b73"
      },
      {
        "id": "sans-observation",
        "label": "Sans observation",
        "kind": "absence_observation",
        "fill": "#f8fafc",
        "stroke": "#475569",
        "line": "#475569"
      }
    ]
  },
  "prestations": {
    "status": "valide",
    "statuts": [
      {
        "id": "58554fd0-fcc2-45b6-aa19-cc4a897af3fb",
        "code": "PLANIFIE",
        "label": "Planifié"
      },
      {
        "id": "9ee713ca-13a1-4358-b5d8-fa79627fc256",
        "code": "EN_COURS",
        "label": "En cours"
      },
      {
        "id": "421801d8-30be-4a5a-8e18-cb2b9ac0ea37",
        "code": "TERMINE",
        "label": "Terminé"
      },
      {
        "id": "fdd48590-aace-4693-946e-80c1f4d8693f",
        "code": "ANNULE",
        "label": "Annulé"
      }
    ],
    "classification": "Violet familial ; carré/tirets Planifié, losange/points En cours, cercle/continu Terminé, triangle/tiret-point Annulé.",
    "filters_app": true
  },
  "backgrounds": {
    "interface_theme_independent": true,
    "dark_context": {
      "communes": "#FFFFFF",
      "bassin_hydrographique": "#FFFFFF"
    },
    "light_context": {
      "communes": "#000000",
      "bassin_hydrographique": "#000000"
    },
    "administrative": "rouge natif de chaque moteur",
    "halo": {
      "light": "#FFFFFF",
      "dark": "#FFFFFF",
      "line_mm": 0.3,
      "for_families": [
        "desordres",
        "observations",
        "prestations",
        "digues"
      ]
    },
    "point_outline": "#FFFFFF",
    "point_icon_padding_factor": 1.1764705882352942,
    "dark_polygon_halo": {
      "color": "#FFFFFF",
      "width_mm": 0.22,
      "families": [
        "desordres",
        "observations",
        "prestations",
        "ah_stockage"
      ]
    },
    "css_px_per_mm": 3.7795275590551185,
    "ign_epure_qgis": {
      "native_max_zoom": 18,
      "duplicate_distance_mm": 32,
      "label_margin_mm": 0.7
    }
  }
};
  if(typeof module === 'object' && module.exports) module.exports = data;
  else root.CartographicCharter = data;
})(globalThis);
