using UnityEngine;
using UnityEngine.EventSystems;

namespace TownGame
{
    /// <summary>铺满屏幕的透明区域，拖动转视角。电脑上用鼠标拖动也有效。</summary>
    public class LookArea : MonoBehaviour, IDragHandler, IInitializePotentialDragHandler
    {
        Vector2 delta;

        public void OnInitializePotentialDrag(PointerEventData e) => e.useDragThreshold = false;

        public void OnDrag(PointerEventData e) => delta += e.delta;

        /// <summary>取走累计的拖动距离（像素）。只由 GameInput 调用。</summary>
        public Vector2 ConsumeDelta()
        {
            Vector2 result = delta;
            delta = Vector2.zero;
            return result;
        }
    }
}
