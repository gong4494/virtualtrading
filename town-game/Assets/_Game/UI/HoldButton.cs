using UnityEngine;
using UnityEngine.EventSystems;

namespace TownGame
{
    /// <summary>触屏按钮，既能读"按住"，也能读"刚按下"。</summary>
    public class HoldButton : MonoBehaviour, IPointerDownHandler, IPointerUpHandler
    {
        bool pressed;

        public bool IsHeld { get; private set; }

        /// <summary>读取并清除一次按下。只由 GameInput 调用。</summary>
        public bool ConsumePress()
        {
            bool result = pressed;
            pressed = false;
            return result;
        }

        public void OnPointerDown(PointerEventData e)
        {
            IsHeld = true;
            pressed = true;
        }

        public void OnPointerUp(PointerEventData e) => IsHeld = false;

        // 按住时按钮被隐藏，就收不到抬起事件，必须在这里清掉
        void OnDisable()
        {
            IsHeld = false;
            pressed = false;
        }
    }
}
