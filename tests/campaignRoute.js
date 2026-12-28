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
    checkpoint: [1455, 5, 1, 1814098701],
    route:
      "OHb29pw6sHawNzh2OznuOHfs+TE5Ozk3OzfvNDI4NDg6OzR3dbN1d/cvOnP3azr29iTvdXY7ODo7djg6d/YuOXY5dO44N3Z1OnT4" +
      "MHV2ObDvdDo5Onc6OXb3pzh29i45OnWzdHc4d3A4NDp1djl27Tp0drB3sPltODd1djt0Nx0=",
  },
  // 3. Clay Switchback
  {
    checkpoint: [1375, 5, 4, 1403919595],
    route:
      "QtDOivamRYhFiPn5O4lC0UOKz0T3YUSJRPb2foqIi4j37c7QiESIRENBQ0JE+R1DiNFDi0OLQ/mpRM5D+GJD0IhE92H4HM/QiEWI" +
      "Rc7RiEWIQUJFQUXPiNBF9/d/Rfamixk=",
  },
  // 4. Orchard Gate
  {
    checkpoint: [1386, 6, 4, 1369582169],
    route:
      "OHb2pnb2ajk6sDs3OHY7OHd0szk6Ozc7OrF2dTh2sHY3ODp1O3Y7ODk6d3R3OLOsOjQ6dDo7Nzk6OTg7OLI7OPnlOXY7sXd1O3V3" +
      "dbJ0djh2O3Q7ObA5Ozo5ODvusXZXFjh2sHY5djmys/enODv2Ljk7dXY4dnQ6Nzg7dnU47zc5d3U77Ds=",
  },
  // 5. Granite Fork
  {
    checkpoint: [1372, 6, 4, 3225111255],
    route:
      "9qY69qY6Nzo4N7A6Ozl3sXd0d/Yuszo7sLI5Ojd0OnV2OPnlOTd2sTo5dnU6dTiydHY4djt073U67Th3sHdwOzo47vfjd3Q7dHc4" +
      "OTj55bF2dDp0+DBwOHc4+W0573U4OjiydTh2OPhsOfhsOXR3dTt0OyM=",
  },
  // 6. Moss Crossing
  {
    checkpoint: [1409, 7, 4, 2353844709],
    route:
      "OO729vYaNzqwNzh2Ozk6O3Z0O+w5OzhzO+s5Ozl2Ozc4dXTvsrF0dzqxODp0djs6OTg796c4Onc4+al0Nzs5dzl3dLN1ODn4+J47" +
      "dO+wdokgODph8gI6dO44djt1+TF0szo0dHY7dLI3cLNwdzn5bTh1ODo4dTp0djh2dDogBw==",
  },
  // 7. Split Stockade
  {
    checkpoint: [1599, 8, 4, 4187559683],
    route:
      "QopCRPamis5EiEFCikVDRPljzkVBRfenzkSI0ImLQvljQYnOivcb+BxCikKKQ9HOi0OLQkGJiven0ELQiEXO0YhFQkPORfft0M6K" +
      "Q9HOi0PRREKJ+amJRYlEiESIRIhD0IlBQomKQ9DP+GJDiPn5gYlFz0UZ",
  },
  // 8. Willow Ford
  {
    checkpoint: [1402, 8, 4, 746870193],
    route:
      "OHZ0snR2O+w673Q7dPkxdLN0dzp0sjuwdqw4OnQ677E4OvIq7HY46Hawsjc7OPUtODl3dDrtdHc46Hew7nSy7zo5OLJ1OLN29y84" +
      "OnTtODr2avmpOXdwMnR3sXess/j4JnQ6dDo3OnU4d7A7dDs6Iw==",
  },
  // 9. Reed Islands
  {
    checkpoint: [1746, 9, 4, 991464815],
    route:
      "9vZgdnQ6sDk6sDs3OHY7sHc4c3c4dzr3pziy7Dc6dbN0+ak4czs5Ozk6OHZwOnT4MPWlsTs4d6w6rHesMjj19V86Ozc4cHQ7N3Cq" +
      "ODTw8B46Ozc4cDg7Nzo4cDg6O3M4dzpw8KA7NHbrODTw8JY4cDg6dzc6OHA4czg6cG46O/X11zg0OHB0+DBzOTo5O+w77PmpsXd1" +
      "dzk3",
  },
  // 10. Flooded Switch
  {
    checkpoint: [1383, 9, 4, 563241405],
    route:
      "OHZ0snQ6c+w6c3d1+fn50Tg3Ojk6OXewdrB2dDd2O7A5Nzp37jk6Ozc4Ojg5Ozd1sjg6ODp0OzQyODs3O+43dnN0Ojc4O3Y7NDg7" +
      "+OQ5ODrvOjl2OTg6OTs5dzk4+TF1O3Q7Oqw4OnSzOjQ4OnU3d6ywOzo46Hc67Dp0sjs6d3V3OOh3dDo4GQ==",
  },
  // 11. Sluice Works
  {
    checkpoint: [1378, 9, 4, 4008639003],
    route:
      "OHZ0OnTu9vbYs3U4s3SzOTg5szizdXc5Ozc5Ozj4MDt0O3R3OTg5szo4d3Q5djs5dHY5dnQ6OTt1djl2dTqTFvZqOzc7sXZ0sjux" +
      "d3Q7OPkxOnU67LLyKnZ0OnR2NzmydO8573Q3OzryorB2OO51Ond0dzh3NDI0ODs4OyM=",
  },
  // 12. Broken Aqueduct
  {
    checkpoint: [1397, 10, 4, 1681056265],
    route:
      "OHb29iR2ODr1LTs4Ozo5+W04d/Yus3Q5d7F3dTt1dzl396c4dnQ7N3R3OHZ0OnR2dLJ1+PgmOHM5Ojc6s3Q7dHc4dzR2OHZ0+DCx" +
      "dHN3Nzo5NztzOTf3LzjtO3V3dbN0dzj5qTg3OXc47nQ6dLJw+DA4OTt2ObN0d3Q7Oi4=",
  },
  // 13. Estuary Bend
  {
    checkpoint: [1459, 11, 4, 627173639],
    route:
      "OHZ0Ovb22Ds6dDd0Nzk6Nzg7dDk4OXY7dO86OHc0ODs6NzivOzo0O3T55fjkNHb3Lzg67HY5Nzg5Ozl0djt0d3WzNzo7OTc6Ozg6" +
      "Nzp1snV2OXZ1sHewdzc5N3V3dTt1OLLsOTg5Ozl2O3Q7Ojc5dzg6dLI7dTc6d7A6dTo3OnQ6O3Q7djn5+fnROjt1O3UF",
  },
  // 14. Tide Locks
  {
    checkpoint: [1391, 12, 4, 224395925],
    route:
      "OO50Ojh2ODuwdzg5+fljdHc4OrA7Nzk3OTr2ajs4rzo49fVfOvWlNDg7ODs3dDs3OnU4dvLed3Tvczg5dneysHby8iA6cHY0drF2" +
      "dbJ0djt0s3Sz7O+ydLLsO3R3dDt0N3Q6ODs6NDo0dDk4Ozc6N3U7OXQ6Ozc7OnU7OXQw",
  },
  // 15. Brick Kilns
  {
    checkpoint: [1378, 12, 4, 1177757235],
    route:
      "OHZ0snQ6c+yzdHc4d3Q7dHewO7A7OnU3O3Y4dzp3OTg5Nzk6Nzs6dDo7ODd1djl0N3Y5dnU6dTiysDk6dbN0dzg0dzk3ODpwdven" +
      "OHawduw6OzjvOK91dHc69+N2dDr2ajk4Ou/3pzh37Dc7cLJ0djg7Nzg5OrF3dLN1dzg7Oic=",
  },
  // 16. Freight Ladder
  {
    checkpoint: [1431, 12, 4, 90058593],
    route:
      "OPhsdHY77Hc4d3Q7dHc5d3T5qew7OjmzdHY4N/j4Jjt0Ozh3sTh2sHax7nQ6dDk6sXewOzd0Ojk79/f3Gzp0drA5szmzdHewOzhz" +
      "d3Q6dXY5dnQ6dHY5ODmydO8573Q3s3V3OXd1O3V3OXR2dPgwcHZ0OnB2OXaxOhk=",
  },
  // 17. Foundry Yard
  {
    checkpoint: [1509, 12, 4, 1212988831],
    route:
      "OHb29iR27Dc6sDc4djs57jh1Ozew+W04szc7OjuyOHc6OXT5+Sc6sXZ1OuM+dHaw7jl07zp1dnWz7Hc0dnQ6dXb3a3ew+TE6OPlt" +
      "9Wk5ODk4OTg6Nzs5OPX19VU4djh2rHZws3R3OHc6dTp0djiyNHZ0OnV292t3sHc4O3U7OBk=",
  },
  // 18. Scrap Tangle
  {
    checkpoint: [1378, 12, 4, 923276397],
    route:
      "9vZg7vYuOTo7ODs4OTp3Ofn5nzns7jh2zxY69y93dLN0OTh3OXc6dLJwsnR2ODk6O3WzdPkxOjl2sDc4Ojs4O3AyOjR0snV2OXTv" +
      "rHY5dHc4dzqsdnR2dDo3Ojk3OTg67/enOHfsNzt1snR2ODs3ODk6sXd0s3V3ODs6Jw==",
  },
  // 19. Engine Hall
  {
    checkpoint: [1573, 12, 4, 4222417739],
    route:
      "OHZ0OvZqOjg3djh3sPn5ny8CO3M7OrB3OnRw+PgmODt0Ozd1Ozc6Nzg6dzc5djc5OnQ7Ojc5Ojk7N3R2OXQ6dDk7dTc7Ojg6dO07" +
      "OnQ6O3M5Ojk4N3Q6Nzk3dTg6N3TvOTs5dDo7NzixczqwOzc5djvtdvYuOzg7OHU3Ojc7ODs4dTp3dLN1dzl3cDt1szk7dbA6dHY5" +
      "+Gw3Ouw6OzR2dTp1djl2dQU=",
  },
  // 20. Cinder Conveyor
  {
    checkpoint: [1521, 14, 4, 1935318457],
    route:
      "OHZ0svbi+fljdHc5d3Q77Dt2dLJ0+DB0drHvODt0Ou2wOTv343Y4duw3Ojs4d3U796d3cDvoODc0Ojs3Ojs3ODnrOTg6dzc6OHU4" +
      "Ojv19Zs4dTg6dzd2O/WlODt1rzk49fVfOjs3OHU4Ozc6ODn1aTg7da84OXM6dHY47jt1s3D5MXQ7GQ==",
  },
  // 21. Blast Doors
  {
    checkpoint: [1405, 16, 4, 831679287],
    route:
      "OHY29qY69vYkOjc67DvtOHc6OXR3NzmzdO7343Y7OHfsd7A3dzo5drF2dLKwdjs5dO+xdnWz9i40s3WwsnDuOXY7sHd0Ozo5dvfj" +
      "dvZqOnWzdHc473V0Nzpwdjl2OXawdjuxd3U7dXd1s/biOgU=",
  },
  // 22. Raven Ridge
  {
    checkpoint: [1378, 16, 4, 1900083013],
    route:
      "OHZ0OnR2dDo3dHew+TH2prM5OHc5dzk3dDo3Ou2yuyp29i53ODdwOnQ3Ozo5dvcv7HY4djt1dO+xdnXvdDl2sTg6dHY4sjc6dDt0" +
      "dzc4s/f391c4svb2JDk6dPkxOnU7sDc4O3V2OXSydXftdzh3dLM6NHQ3OiM=",
  },
  // 23. Talus Fan
  {
    checkpoint: [1440, 16, 4, 3471300963],
    route:
      "TE4kxvZCJ+xPdJ8k+R0k+R1MI5wjJCd1TnX4HCT4HCROJSb1GSckJyb1QU1LJE50T3QnTCckIyQnJHclTnVPnE8kICZMTiROdU4l" +
      "JCMkTnd1T+2fJCYjJkwmJ3QmSyAeSCcmTyBMTiROJ3VPSCRPdCdMSyRPxSROIyQmcE/3QyR2THZMnnVPdE90nyRNdyRPJE0kTkx2" +
      "TXZMdkzGJE1OJE51JnRPJE91T0wj",
  },
  // 24. High Pass
  {
    checkpoint: [1375, 16, 4, 2510327057],
    route:
      "9vb2zjt0s3Q7N3Y47jc6OTo7Nzg7NzlzO+s6dXf34zg7dHc4d3SzdLJwdjl2dDp0djk4OXY5Nzp0Ozo4czk6Ozh3dbN0Ojc7NzQ7" +
      "OjQ6dDs3NDtwdvenOHd0Oziyse6wdnV3OHd0s7E4dzT5qbF2sO6xODvsdzk3ODk4O3YF",
  },
  // 25. Slate Terraces
  {
    checkpoint: [1548, 16, 4, 351293903],
    route:
      "OHZ0Ojv29vaS+fknOXex7uw3OrF2dPhsNzo4OTg3ODs3O3V3OXR3OvfjdnQ67Dp1OLP3p3dwO/IqOPX19fX19fX19fX19fX19fX1" +
      "9fX19fX19fX19fUPOHaw7rB3dDs3",
  },
  // 26. Stone Needle
  {
    checkpoint: [1405, 17, 4, 1873087261],
    route:
      "OHZ0Ovb22Ds6dDd0Ozc6OTqzODuwdzh3OTg3OLE4dnQ6dXaxOLN0szo5djjtsu04drB27Dk6OHd0O3V3OXN0OTg6ODk7Nzk6OHb3" +
      "9yU7dLN0d3R3sPhsOXZ0dvenOHc4d3R3kxbsdrF2NHawdjuxd3D5+Sc4N3c6sDk6BQ==",
  },
  // 27. Echo Ravine
  {
    checkpoint: [1388, 19, 4, 2889031803],
    route:
      "QtCIRIhEiEX29n6LzkVBREPQidGIzUVBREJBQtHPi0KLQolCQ4r37UJE9vY4REWIQ0X3YUXO+WNC0YqIQ9BD0URD0ENBQvenis9E" +
      "9vb2ENFE92FFiET37Yr27ETO+ByJQotCiUUP",
  },
  // 28. Quarry Ring
  {
    checkpoint: [1535, 19, 4, 357326185],
    route:
      "OHb29iR27Dk6dDd0O6+xODk6ODs6+fkn9mo5Ojux7jjudDo3OHU4Ou/3p7B3sKcCODp3OXR2cDp0dzhwdvcvsDvsOXc6OXZ0drF3" +
      "OXewOzd0Ojk6dzr392E4OnR2sHY7OXd0+TE5Ozk4O3B3OfltOXR2dDp1dnR3OXZ17nQ57jl2dTp1di8=",
  },
  // 29. Rampart Approach
  {
    checkpoint: [1443, 20, 4, 1034408295],
    route:
      "OHZ0Ovb2nDo5dDtzODk6OPnlODez92v4+GL2ajc6+eU5OLP3L+45+Kj2Ljd2+eU5OLP3L3ZwOPj4JvYudvnldLM5d/cvOHY4+Phi" +
      "7zjvcLB2OzR3seyycHexd3U7dbN19i47djh2OHYZ",
  },
  // 30. Signal Maze
  {
    checkpoint: [1374, 20, 4, 3425873909],
    route:
      "ODr29iQ6dLI37HY4+fn5WTl3OnQ6dHY7Oe50+Gx0OXc4djk3O/f39xt2OHb2pnY5dzh3dXewOTs6OXaxdvYusu04dzh3sDn5bbF2" +
      "dbJ0djiysTg7dO857zh2dTp1dnWysHexd3Q7dHc4s3Q5Ozc=",
  },
  // 31. Redoubt Chain
  {
    checkpoint: [1353, 20, 4, 2787258515],
    route:
      "OHZ0Ovb22Ds6dDs6OHZ1OLN07zg5szixdnSydDk67Th3sDs3ODdrArA7dXY0dnU6dHY4snU7dO8392t39i53sTg6dHb3pzt0szg6" +
      "fyp0NHY0dnV2dbI4N3Y577B3dDt0s+x3NLN1OHY4dnSydbB3Nzh2OTc7GQ==",
  },
  // 32. Crossfire Courts
  {
    checkpoint: [1616, 20, 4, 2862509761],
    route:
      "OHZ0snR2dDs3Ovam+TF0szhzOHc4NLN0OTs5djh2OHX4MDs4s3CydTh3ODk4Ozc7dXY4svfjdLGz92s4OTo79Wk6O684dTg7Nzo4" +
      "dTj1LTs3Ojk49fX1GTh1ODp3Nzo4dTg6NDh3Nzs69fX1VTg3OTo79fVfOjQ4d/X19fVLOThzOjv2Lu45O3Q5+TFws3U7Dw==",
  },
  // 33. Bastion Teeth
  {
    checkpoint: [1391, 20, 4, 268323327],
    route:
      "9vbY7rA5OnQ7ODk6dfmpOHd1O/amOTt2dO5zOjk6OTuwOjs5Ozk4O3Y7Nzv3pzg6dHY4Ozp1s3R3ODs3sTqwdzo0drF0dnQ6Nzg7" +
      "dnU47zc5d3U77DtwdrE4srA5OnWzdHc4d7E4O3CzdXc6OXaw+Gw5OrB3dDp1djh3OHUx",
  },
  // 34. Last Causeway
  {
    checkpoint: [1458, 20, 4, 483149261],
    route:
      "sO44Ovb2YDk67Dk69i479y+wOzhzOzo4NzuvOjk6N3Sz9/f3Gzh3dDs0OHasODp07uw7OvYuOzc5cziz9/cl9uL4MHU4dzk39y/s" +
      "Ozc492s6ODc6N3X5MXSzdHc4d7B2OzjvdTt1OHY4+DB3+Phid/f3JbJ1djk=",
  },
  // 35. Ironwood Keep
  {
    checkpoint: [1355, 20, 4, 2131519915],
    route:
      "9qZ2dHc6c/amdzj5qXR3ODs5dDtzOjh1OnR2OXaxsnc4+W06dTh2ODc0ODtwOnA4+Kg3OnU4dzh3dDs6OTg7Ojl29+N0drA7Ou07" +
      "dHc47zo7OHZwsvcvODr2ajo7OXd0O3R3NHc4O3D4MPcvOHY4OrB2Ozl3dDt0dzQ7Nzsu",
  },
];
