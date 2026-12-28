// Exact controls from a continuous solo run produced by scripts/campaignPilot.mjs.
// Checkpoints list battle ticks, remaining lives, tank level, and simulation seed.
// Each base64 byte encodes an action (0–9) and a repeated run of up to 25 ticks.
export const CAMPAIGN_SEED = 1;

export const campaignRoute = [
  // 1. Ironwood Depot
  {
    checkpoint: [1476, 3, 1, 1587069247],
    route:
      "OHb29vZWdnQ7Oq84Ozhzd3Q7dXc4O3U7Ojl0Ojd3OnU3OHc0OLM6dTroOPLyXDpw7vb22Hc4Ozd0+TE68vIgOHaw+Kg5N3TvODtz" +
      "dfnlODk4N3Q7Ojk4OTs3OXQ7Nzo3Ozg3Onc5+DB1du12OPgwNzo4dTg7dHc4dzn55Tc6sXM7sDs6OTo=",
  },
  // 2. Timber Spur
  {
    checkpoint: [1520, 5, 1, 1814098701],
    route:
      "OHb2pnb2anawNzh2OzmyOXQ6N3Y3dbM4OXc4Ozc5O+t0OTg7Nzs6dTizcHc5Ozk79y/2Ljs4Ojf4MDh2OzR2Nzt0Ojc6Nzs5OO44" +
      "czp073U6cDg0djl2dTrtOHZ0drA5OzmzdHc4d3Q7Oe/tsnT45HU4dzj5bTn5qXU4djh2dDp1OLM6Ozo5dnU6dXY5OrAP",
  },
  // 3. Clay Switchback
  {
    checkpoint: [1515, 5, 4, 1403919595],
    route:
      "TE72Qk724p7snk9Nnk9Mnk9Nnu9OTE/s+UWe7Z73k0yfnO9MT01PTJ9M+JSbnPj4Op9OnE1MS51MT+xOTZ7394n5RUxPTk/sT+1O" +
      "TO5M7kye7E9N70yfTU/yPp9M7kz4RJ9N70jvTE5PTO5p",
  },
  // 4. Orchard Gate
  {
    checkpoint: [1378, 6, 4, 1369582169],
    route:
      "OHb2pnb2ajk6sDc4djs57jh37PkxOXc6dzc7dbKxOjQ4O3Q7ODs4OnA6dHc6Oe6xODrsOjc6dTt07zc5drE4s+w7OjmzdDp1d7E6" +
      "d7DvOnU4djh2cDp1djjudDo5Nzk6dO+xdnWz7Dc7OjR2dDp0djk6sTg7dHc4dxsWMjQ4Ozg7Iw==",
  },
  // 5. Granite Fork
  {
    checkpoint: [1379, 6, 4, 3225111255],
    route:
      "9mo69vYkdjfsOnc5Ozk7N3Sz7DezdHV2dLL3p+84d3TvNzs6dDo4snV2OO45djc4OXTv96c4d/YuOjs5Ond0djl27Tt0s3R3ODc4" +
      "djh2dTp1djjudDk6sTg7dHc4d3V3dDt1dzl3sXc6OHZ0OnR2ObJ0s3CwOzA=",
  },
  // 6. Moss Crossing
  {
    checkpoint: [1352, 6, 4, 2353844709],
    route:
      "OO729vYaNzqwNzh2Ozk6O3Z0O+w5OzhzO+s5Ozl2Ozc4dXTvsrF0dzqxODp0djs6OTg796c4Onc4+al0Nzs5dzl3dLN1ODn4+J47" +
      "dO+wdtmEOiUMOzTusO50OnU4ObI4OfmpODc0O/VpO+50drCzOHY5OLMP",
  },
  // 7. Split Stockade
  {
    checkpoint: [1672, 7, 4, 4187559683],
    route:
      "OHY29qZ2OHbsOnT5+fnRdDk6de44OTo4+DB0OnX5+Sd0O+50dnA6dTiyODc6OTpzOjs4dznvrDjy8iDw8PDw8PCqNDj19fX19fX1" +
      "9fX19fX19fX19fX19Zs4NzTwoDg0Mjp0drB3OPJmOHd0O3R3JA==",
  },
  // 8. Willow Ford
  {
    checkpoint: [1391, 7, 4, 746870193],
    route:
      "OHZ0snR2O+w7ODs4O3T5qXQ7dO84dnQ6OXY0dnT4MK87dHc0Ozc4NzizOqw4OnT4MPcvODrs73b3p/ZqNzs6ODc7OTs5ODo7Nzh1" +
      "dO+xODt0szo0ODroMjR3OnQ6sPWlODmzOnQ67/IqODp0djj4qHU473b3p/YuOy0=",
  },
  // 9. Reed Islands
  {
    checkpoint: [1619, 8, 4, 991464815],
    route:
      "9vZgdjh2sDk6O7A7djs5Ojt2OPkxdLM4OXZwOnTuOHY7dbN0+eVzOTs5Ojh2cDp0+DD1pbE7OHesOqx3NDhwOnM79fUjOHV0dzp1" +
      "rzk49fVfOjs3OHU4Ozc6OHU4Ojs3ODt1Ojg3dzhzOfXhODn19Zs4dTg6dzc6OHU4rzk3ODo79fX1GTh1ODp3Ojj4MDc5Ojk7sHct",
  },
  // 10. Flooded Switch
  {
    checkpoint: [1447, 8, 4, 563241405],
    route:
      "OHZ0snQ6c+w6czk7OTs5+fljObM4czo5drPsOnR2sDeyODp0djiyODo7OnRwODp0dzQ4O/JmOuyyNzs4Nzo7OTo473Q6NLM6NDg6" +
      "8mY7dHY4dnR2szo5OO45djs6OTg696c4O3TtODr2pvmpObNwdzR3dfkxOXZ0OnQ6OXR3Nzk7OTg7Ojg6N3UJ",
  },
  // 11. Sluice Works
  {
    checkpoint: [1372, 8, 4, 4008639003],
    route:
      "OHZ0Ojh2ODd29vZgOjg6dzg7ODuwO3WzOPmpdTuxsrA5Onc4O3Y4N3axOHZ1drtmsLJ0djk6sO+xdzTsO/KidHZ0+DB1O3R3OHd1" +
      "dzd0NzvyojuwdnR2dTt0dzj5bTl3dTtzd3U4+DB0snB2s3Q7OLM6OXQ6Iw==",
  },
  // 12. Broken Aqueduct
  {
    checkpoint: [1463, 9, 4, 3452328319],
    route:
      "OHb29iR2sDs4czl3OvltdDuwOjh36zo7OTg5OnT4MDk4sTg7dPn5Jzo4djl26Dr2Lu50szr392E4s3Q6dfiodHU7OTs5Ozh3dPkx" +
      "ODs4+ak5ODo5O3Y4dvVpODt0Ojt0Ozc4djl2ODp0Ojs4O3U3OjQ4dtlI+DA46zl3Ojuwd3Q7cHc5d3Ax",
  },
  // 13. Estuary Bend
  {
    checkpoint: [1599, 10, 4, 2097314125],
    route:
      "OHZ0Ovb22Ds6dDd0Nzk6Nzg7dDk4OXY7dO86OHc0ODs6NzivOzo0O3T55fjkNHb3Lzg67HY5Nzg5Ozl0djt0d3WzdDl27XY4drA5" +
      "OnV3OHd0d3U4dzr39506dHbsN3RzOTuxNzp0OTp3sHc3OLF2dHZ3OPn5+R05d/f3nfb2JDo3sPj4nnU6dRk=",
  },
  // 14. Tide Locks
  {
    checkpoint: [1596, 10, 4, 2483200299],
    route:
      "OO50Ojh2ODuwdzg5+fljdHc4OrA7Nzk3OTr2ajs4rzo49fVfOvWlNDg7ODs3dDs3OnU4dvLed3Tvczg5dneysHY0dDp0svIqsK87" +
      "OK80OnM7ODQ7Nzo46zQyOzjuOzo5Nzg5Ozd0Ozo5Ojk4O3Y5s3Q5OLJ1dzl38vIgdzR3cDvts3U4s/biN/j4YjivOTs5Og==",
  },
  // 15. Brick Kilns
  {
    checkpoint: [1377, 10, 4, 1444691097],
    route:
      "OHZ0snQ6c+w6c3R3OO85O3T5+Sc4N3c6ODp0djewOjd0djt1Ojk6dXY5Nzg5drF27TrsdvZqdjs4OzjvODuwdzo0drF0dnQ6Nzg7" +
      "dnU47zc5d3U77DtwdrE4srA5OnWzdHc4d7E4O6cCOzg7Ou2ydHY4dnSydTp0szg5dHcZ",
  },
  // 16. Freight Ladder
  {
    checkpoint: [1377, 10, 4, 1854208791],
    route:
      "OPhsdHY77Hewd3R3OPkxOfkxsDo7dHZ0+PgmOTp0Nzg5OHc5N+079i43OTs5djl2dDr3pzg7dPkxdDs4N3V2kxZ2dTp0dvYudjs4" +
      "+alwODf5bXV2OXZ0Ojj4MDt1O3R3OHd1dzl2dDpwdjl2dDp0dvdrd7B3OHc6OXd0HQ==",
  },
  // 17. Foundry Yard
  {
    checkpoint: [1384, 11, 4, 2146152485],
    route:
      "OHb29iR27Dc6sDc4djs57jh1OzewObM4dzh3Ai939i45Ojlzf3BrODp0djs6ODc4dzd0O3R2NDo3ODd2dbN0dzR2OTc4snV29y84" +
      "djg6sDqxd3Q7dO85dHV2cLKxdvZqdjs5d3T5MXU4N3WzcPgwdDrsdjl2OzjvN7F2Oew7Iw==",
  },
  // 18. Scrap Tangle
  {
    checkpoint: [1404, 11, 4, 347222851],
    route:
      "9vZg7vYuOTo7sDk6d3WzOHd09fX1GfhssDs5dHc496d0Ozg7dHcqnRY47jh2OXY5du/3pzh37Dc7sXZ0OnQ5drE4s3TvNDg0dnU6" +
      "7To5dvbiOTiydTj5MbF0d3Q7N3c3Oe739yU7dHc4d3Q7OHc4dnQ5Og==",
  },
  // 19. Engine Hall
  {
    checkpoint: [1368, 11, 4, 2642427889],
    route:
      "OHZ0OvZqOjg3djh3sPn5J+w5ODc4Ojk3dXM6dDc7OTuw+DA5dzj5bTl27LJ1dnWwdjv3a3c4d3R3iSB2dDR2rHY5drB27HY7dLN0" +
      "Nzk4dzl29/clOHawsjd0OTp0szg77Th3sDo4OTs6OTg7svfjd7B3dHd0Ojg=",
  },
  // 20. Cinder Conveyor
  {
    checkpoint: [1366, 13, 4, 3089585583],
    route:
      "QopC+BxCREWIRUL574jR9mCLiUSJRIlEiURCQURCikP4YkVEztFCi0LRQtDOikNEQkFC0fenRfamis9EzopDRIlFzotCQUNCREX3" +
      "98XQ9qaKQ0TOi0PRiNHP0c/RiUKKQvhizkRCBQ==",
  },
  // 21. Blast Doors
  {
    checkpoint: [1528, 14, 4, 3541014525],
    route:
      "OHY29i46ODo4OnQ6dDs4OrD5bbD5MbI4OTs6OXY7k/Lytnd19i47ODqwO+w6dDc6OXY5djg3ODo3Ojn4MDh2O3WzsDs3sDv343ax" +
      "OHY4OrB2Ozl3dHc3sXY57Hc5drF0djg3ODk6sXd0O3Szdjl3ODs3Ozqxdjl2sO51s3V3OXdwO3U4LwJ3OfltdXck",
  },
  // 22. Raven Ridge
  {
    checkpoint: [1374, 15, 4, 2040901211],
    route:
      "OHZ0OnR2dDo3dHew+TH24nc5OHc5szo7czg7dnd19fUjOHd17zg7ODf4qHT4MNnyAnc473Q7djl0N7L3a7A6OO51Oznsd3U7OTs5" +
      "dDs4s+06ObB2dHY3OTs5ODo7ODs3ODt1Ozo5Ozg3ODqzsTg67Dp1dzl3dDt0dzk7Lz44N3c=",
  },
  // 23. Talus Fan
  {
    checkpoint: [1356, 16, 4, 3162612809],
    route:
      "OPhs9i47Ojj5MXR3OPn52/ZqOnR2N3SyODp0O3Y7rHadDHb2Lnc0djQ4Ojl296d29i7vOO47dfn52zo4OTo7OPdrOHew7zc5+DB0" +
      "OvIqdnR2dDo5szo0ODr3pzg7sDc4dzg5OO6xODp0Ojs6dzqxODqwOzc=",
  },
  // 24. High Pass
  {
    checkpoint: [1360, 16, 4, 1279183175],
    route:
      "9vb2zjt0Ozg7czpzODs5OHY5Ojk4O3R3cDs5sjl2dDo7OXftO3T5MXR3N3SycDp1dnSydDk6dXc4d7Cvd3R1dnA67Th27HY5dzl3" +
      "sDs3dLGwObNwdnWy9i43O3XudHc5ODl3dLP3pzg6dHY4N3Y7OXd0O3R3OHN3Iw==",
  },
  // 25. Slate Terraces
  {
    checkpoint: [1521, 16, 4, 2419888341],
    route:
      "OHZ0Ovb29ho7OnQ7OfkxOO+x7DR0drE4OnR296c4dzcvAjh3dDQ4dzroOnA6dXZ0OvYuNzg3OnV3OXd1O3WzODdwOnB3dfX1mzg5" +
      "9aU4OfX19fXDOjv1LTk49fX19cM4dXQ5Ojs6O/UtOTj19V84dnQ6dHY5djuwd3T5MToa",
  },
  // 26. Stone Needle
  {
    checkpoint: [1378, 17, 4, 1388343923],
    route:
      "OHZ0Ovb22Ds6dDd0Ozc6OTqzdHc5ODc7OHc4dTiyObL39/dXOLL2pnY7dDt0dzh3OnQ6+W05OLM5N3Q6Ozk3OTo7OHaxdLJ1du13" +
      "OPkxODt0OXc4djjuOXZ0OnR2OTo4N3R3dbNws3V3OnSyNHY47vdrdzh3dHex7CY=",
  },
  // 27. Echo Ravine
  {
    checkpoint: [1905, 19, 4, 439404961],
    route:
      "OHZ0OnR2N3Y7dHZ0Ozg3OnP29iR3dDs46zv1pTk6Ozc4du049+P29iQ77Dc5OzjrO/X1Xzp0szl38vLUOzQ7JYSqODTw8PDw8PDm" +
      "ODQyOzr19fVVODTwoDo79fX19fX1Nzg08PDw8PDw5jg0Mjo79fX1VTg0bjg6czjoOnWydfgwNnT0pDh3dDR3GQ==",
  },
  // 28. Quarry Ring
  {
    checkpoint: [1372, 19, 4, 56669663],
    route:
      "OHb29iR27Dk6dDs4Ozp3dDs3sXd0dzg5OnU6sXawOjg5drN0szixOjju9/dhODp0dvamNzo7OHd0d3Q7Ovf3YTg6dHawdjs5d3R3" +
      "OK91dHc69+N2dDr2ajk4Ou/3p7A7sHdwdjh2dDo7OXd1OHd0Nzh3cDt0OSY=",
  },
  // 29. Rampart Approach
  {
    checkpoint: [1456, 19, 4, 2066021037],
    route:
      "OHZ0Ovb2YDo4N3Q7OXQ5OvkxdHd0dzd3Ojh3sTj4MDg0snU4dzjvOnA6Ozh3OjR2dTp1OHY4O3R2sXT5MXbtOO84dzg7dXd0snV2" +
      "OTqw77F2O7B3Ojl2dTp0djc4Ozg5Ojc5+TE6sXZ1sLM4d7E4OnR2OHY4dTs4O3Y5dzg7sTg7dHc4dzh1Ojg6dyU=",
  },
  // 30. Signal Maze
  {
    checkpoint: [1350, 20, 4, 2645155723],
    route:
      "OHZ0Ovb29pI3Ond0d3Q5dzg7c3X5qXU7OjjukxbuO3SzOLM6OXTusXZ1Ojh2sDk6O3WzdPkxOnV2dDl0OXZ1snTu7Xc4d3SzOjs4" +
      "dn+iOjQ6dTh2OHb2Ljs4Nzk7sTc6dDk6d3Q7dDk7sXawdjuxd3Q7dHc4cDo4",
  },
  // 31. Redoubt Chain
  {
    checkpoint: [1352, 20, 4, 3628208121],
    route:
      "OHZ0Ovb22Ds6dDs6OHc3OTo4+TE4O3SzOjh2sXTu96d0O7CzdTc4cHZDKnbt+DA4Nzo3dXewd3Q7dLM0ODc4O3CzdXc6dDp0djh2" +
      "cHZ3ODs3ODc4OnB296c4drCyN3Q5OnT5MTqxODv2LnM6cDI7NHSydXY5dPltNDs3OA8=",
  },
  // 32. Crossfire Courts
  {
    checkpoint: [2276, 20, 4, 3198581623],
    route:
      "OHZ0snR2dDs3Ovb2YLOwdzk3Ozg7dfltNDo7NDk4+Kh0djk7dDc5dzh3c3c5dzo7NDg0ODo4svdrOzh2se85OPcvNzo79eE7N3Y7" +
      "9fX19fX19fX1zTo4d/WlOTg7Ojg59fVfOTg6dzc6OHU4Ojv19fX19fX19V86OHf1pTg5Ozc69fVfOHU4Onc3Ojh1ODo79fX19fX1" +
      "9fUjOjQ4d/VpOTg7Nzo4+Pie9vYk+fn5WXQ7Dw==",
  },
  // 33. Bastion Teeth
  {
    checkpoint: [1413, 20, 4, 1725904261],
    route:
      "9vbY7rA5OnQ7ODk6dfmpOLM5OzqwOzc6ODs6dPgwczo5Ojk7sDo7OTs5ODs6Ozo3d/drdvYuOTp1dzh3ODc4O3U7dLL39yU4svZq" +
      "djs47zf3a3R3ODp0OXd1OO44djg6de6wOTc5Ojk4Ozo4Ozc5Nzk7dTg5dzn5bXA7N3d0dzh3dDs3O3U7Ojh2GQ==",
  },
  // 34. Last Causeway
  {
    checkpoint: [1403, 20, 4, 525161891],
    route:
      "sO44dvbid/amOzd0Ozr3L3Y5d3WzdTiy9i52OznsO3U77bA7OK879Wl2Ozk4NzixsHd292v2Ljc5O/VpOXY3Ozj3L/ZqOzo5Nzg7" +
      "OjlzODs692uwOrA3OTo7OTs5dDo7Nzh1Ozc6dDo5Ozg3Ozo4NztzOXY7Nzj5+flZOTt2Ozl3sS0=",
  },
  // 35. Ironwood Keep
  {
    checkpoint: [1516, 20, 4, 2156779345],
    route:
      "9vYkOjg3Ojl0O7B2sDewOTs5Ojd0OTp0s3TvdHc5dznvse91OnQ6dLJ1djnudDprAu6xOHb2LnU6dTh3dHc4c3Y7OHc6sXaxODr2" +
      "ajqxdzjvsXY5dHc4dzqxdnR2dHY3Ozk7Nzl0Ozc4dTt2dLN1d3V3sLJ1szl3OO+x7zl3sXbsOiM=",
  },
];
