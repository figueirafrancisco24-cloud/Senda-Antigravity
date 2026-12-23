#!/usr/bin/env python3
import argparse
import io
import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import requests
import yfinance as yf

URL = 'https://en.wikipedia.org/wiki/List_of_S%26P_500_companies'
FUENTE = 'Yahoo Finance via yfinance; Close'
COLUMNAS = ['ticker','fecha','precio_cierre','moneda','fuente','ajuste','validado']


def universo(carpeta):
    archivo = carpeta / 'componentes.csv'
    if archivo.exists():
        return pd.read_csv(archivo, dtype=str)
    r = requests.get(URL, headers={'User-Agent':'LumenCapital-academic/1.0'}, timeout=45)
    r.raise_for_status()
    tablas = pd.read_html(io.StringIO(r.text))
    tabla = next(t for t in tablas if {'Symbol','Security'}.issubset(t.columns))
    tabla = tabla[['Symbol','Security']].rename(columns={'Symbol':'ticker','Security':'empresa'})
    tabla['ticker'] = tabla.ticker.str.strip()
    if not 450 <= len(tabla) <= 550 or tabla.ticker.duplicated().any():
        raise ValueError('Universo inesperado: revisar lista antes de continuar.')
    if not tabla.ticker.map(lambda x: bool(re.fullmatch(r'[A-Z][A-Z0-9.-]{0,14}',x))).all():
        raise ValueError('Ticker inesperado en la lista.')
    tabla['ticker_yahoo'] = tabla.ticker.str.replace('.', '-', regex=False)
    tabla['lista_consultada_en'] = datetime.now(timezone.utc).isoformat()
    tabla['fuente_lista'] = URL
    tabla.to_csv(archivo,index=False)
    return tabla


def descargar(ticker, simbolo, args, cache):
    archivo = cache / f'{ticker}.csv'
    meta = cache / f'{ticker}.json'
    if archivo.exists() and meta.exists() and not args.actualizar:
        datos_meta = json.loads(meta.read_text())
        if datos_meta.get('desde') == args.desde and datos_meta.get('hasta_exclusivo') == args.hasta:
            return pd.read_csv(archivo), datos_meta
    ultimo = None
    for intento in range(3):
        try:
            obj = yf.Ticker(simbolo)
            h = obj.history(start=args.desde,end=args.hasta,interval='1d',
                            auto_adjust=False,back_adjust=False,repair=False,
                            actions=False,raise_errors=True,timeout=30)
            if h.empty:
                raise ValueError('Sin datos para el intervalo.')
            moneda = obj.get_history_metadata().get('currency')
            if moneda != 'USD':
                raise ValueError(f'Moneda no confirmada como USD: {moneda}')
            datos = pd.DataFrame({'fecha':h.index.strftime('%Y-%m-%d'),
                                  'precio_cierre':h['Close'].to_numpy()})
            datos = datos[(datos.fecha >= args.desde) & (datos.fecha < args.hasta)]
            if datos.empty or datos.fecha.duplicated().any():
                raise ValueError('Fechas vacias o duplicadas.')
            p = pd.to_numeric(datos.precio_cierre,errors='coerce')
            if p.isna().any() or (~p.map(lambda v: float('-inf') < v < float('inf'))).any() or (p<=0).any():
                raise ValueError('Precios nulos, no finitos o no positivos.')
            datos_meta = {'ticker':ticker,'simbolo_yahoo':simbolo,'moneda':moneda,
                          'desde':args.desde,'hasta_exclusivo':args.hasta,
                          'descargado_en':datetime.now(timezone.utc).isoformat(),
                          'yfinance_version':yf.__version__, 'campo':'Close',
                          'auto_adjust':False,'ajuste':'splits'}
            datos.to_csv(archivo,index=False,float_format='%.8f')
            meta.write_text(json.dumps(datos_meta,indent=2))
            time.sleep(1)
            return datos, datos_meta
        except Exception as error:
            ultimo = error
            if intento < 2:
                time.sleep(10 * (intento+1))
    raise RuntimeError(str(ultimo))


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--limite',type=int,default=0)
    parser.add_argument('--desde',default='2023-10-01')
    parser.add_argument('--hasta',default='2026-11-01',help='Fecha exclusiva; primer dia tras ultimo mes completo')
    parser.add_argument('--actualizar',action='store_true')
    parser.add_argument('--piloto',default='datos-locales/historico_piloto_no_validado.csv')
    args=parser.parse_args()
    inicio=pd.Timestamp(args.desde); fin=pd.Timestamp(args.hasta)
    actual=pd.Timestamp.now(tz='UTC').tz_localize(None).to_period('M').start_time
    if inicio.day != 1 or fin.day != 1 or fin > actual or fin <= inicio:
        raise ValueError('Usar inicios de mes y excluir el mes actual incompleto.')
    esperados=pd.period_range(inicio,fin-pd.Timedelta(days=1),freq='M')
    carpeta=Path('datos-locales/sp500'); carpeta.mkdir(parents=True,exist_ok=True)
    cache=carpeta/'cache_diaria'; cache.mkdir(exist_ok=True)
    componentes=universo(carpeta)
    seleccion=componentes if args.limite == 0 else componentes.head(args.limite)
    resultados=[]; informes=[]
    for n,fila in enumerate(seleccion.itertuples(index=False),1):
        ticker=fila.ticker
        print(f'[{n}/{len(seleccion)}] {ticker}',flush=True)
        try:
            diario,meta=descargar(ticker,fila.ticker_yahoo,args,cache)
            diario=diario.sort_values('fecha')
            diario['mes']=pd.to_datetime(diario.fecha).dt.to_period('M')
            mensual=diario.groupby('mes',sort=True).tail(1).copy()
            faltantes=sorted(set(esperados)-set(mensual.mes))
            completa=not faltantes and len(mensual)==len(esperados)
            mensual['ticker']=ticker
            mensual['moneda']='USD'; mensual['fuente']=FUENTE
            mensual['ajuste']='splits'; mensual['validado']=completa
            resultados.append(mensual[COLUMNAS])
            informes.append({'ticker':ticker,'estado':'completo' if completa else 'cobertura_incompleta',
                             'meses':len(mensual),'faltantes':','.join(map(str,faltantes)),
                             'error':'','descargado_en':meta['descargado_en']})
        except Exception as error:
            informes.append({'ticker':ticker,'estado':'error','meses':0,'faltantes':'',
                             'error':str(error)[:400]})
            print(f'  PENDIENTE: {error}',flush=True)
    precios=pd.concat(resultados,ignore_index=True) if resultados else pd.DataFrame(columns=COLUMNAS)
    informe=pd.DataFrame(informes)
    sufijo='piloto' if args.limite else 'completo'
    precios.to_csv(carpeta/f'precios_{sufijo}.csv',index=False,float_format='%.8f')
    informe.to_csv(carpeta/f'cobertura_{sufijo}.csv',index=False)
    comparacion=pd.DataFrame()
    if Path(args.piloto).exists() and not precios.empty:
        piloto=pd.read_csv(args.piloto)
        comparacion=precios.merge(piloto,on=['ticker','fecha'],suffixes=('_yahoo','_finance'))
        if not comparacion.empty:
            comparacion['diferencia_pct']=100*(comparacion.precio_cierre_yahoo/comparacion.precio_cierre_finance-1)
            comparacion.to_csv(carpeta/f'contraste_finance_{sufijo}.csv',index=False)
    notas=pd.DataFrame({'nota':[
        'Composicion consultada al descargar la lista; no composicion historica del indice.',
        'Yahoo Close ajustado por splits; dividendos excluidos. No mezclar con Finance.',
        'validado=true: controles automaticos de estructura y cobertura; no auditoria financiera independiente.',
        'No se interpolan precios. Acciones incompletas o con error se informan aparte.',
        'El cierre mensual es la ultima observacion diaria recibida: revisar excepciones de calendario/suspensiones.',
        'Contraste Finance diagnostico solamente; no prueba de independencia ni equivalencia metodologica.',
        f'Intervalo solicitado: {args.desde} a {args.hasta} exclusivo.']})
    with pd.ExcelWriter(carpeta/f'historicos_{sufijo}.xlsx',engine='openpyxl') as w:
        precios.to_excel(w,index=False,sheet_name='precios')
        informe.to_excel(w,index=False,sheet_name='cobertura')
        seleccion.to_excel(w,index=False,sheet_name='componentes')
        notas.to_excel(w,index=False,sheet_name='LEEME')
        if not comparacion.empty:
            comparacion.to_excel(w,index=False,sheet_name='contraste_finance')
        for hoja in w.book.worksheets:
            hoja.freeze_panes='A2'; hoja.auto_filter.ref=hoja.dimensions
    print('\nResumen:')
    print(informe.estado.value_counts().to_string())
    print(f'Filas: {len(precios)}; salida: {carpeta.resolve()}')
    if (informe.estado != 'completo').any():
        print('Hay excepciones: revisar cobertura antes de importar. Reejecutar reintenta errores usando cache.')

if __name__ == '__main__':
    main()
